import WhiteboardSession from '../models/WhiteboardSession.js';
import LiveSession from '../models/LiveSession.js';
import Poll from '../models/Poll.js';
import { awardPoints } from '../utils/gamification.js';
import { canAccessPoll, canAccessCourseScope } from '../services/accessService.js';
import {
  initOrJoinWhiteboard,
  leaveWhiteboardSocket,
  removeSocketFromAllWhiteboards,
  canSocketDraw,
  recordDrawAction,
  undoWhiteboardAction,
  redoWhiteboardAction,
  clearWhiteboardActions,
  saveWhiteboardNow,
  cleanupInactiveWhiteboards
} from '../services/whiteboardState.js';

// session_id -> {
//   status: 'ACTIVE' | 'ENDED',
//   host_user_id, host_socket_id, host_role,
//   participants: Map<socket.id, participant>,
//   ended_at
// }
const videoSessions = new Map();

const userConnections = new Map(); // user_id -> Set<socket.id>

const MAX_CONNECTIONS_PER_USER = Math.max(parseInt(process.env.SOCKET_MAX_CONNECTIONS_PER_USER, 10) || 5, 1);
const WB_DRAW_MAX_PER_SEC = Math.max(parseInt(process.env.SOCKET_WB_DRAW_MAX_PER_SEC, 10) || 60, 1);
const JOIN_MAX_PER_MIN = Math.max(parseInt(process.env.SOCKET_JOIN_MAX_PER_MIN, 10) || 10, 1);
const MAX_WB_ACTION_BYTES = Math.max(parseInt(process.env.SOCKET_MAX_WB_ACTION_BYTES, 10) || 16384, 1024);
const MAX_VIDEO_PARTICIPANTS = Math.max(parseInt(process.env.SOCKET_MAX_VIDEO_PARTICIPANTS, 10) || 50, 2);
const MAX_WB_PARTICIPANTS = Math.max(parseInt(process.env.SOCKET_MAX_WB_PARTICIPANTS, 10) || 100, 2);
const ENDED_SESSION_TTL_MS = 60 * 60 * 1000;

const pruneAndCountUserConnections = (io, userId) => {
  const set = userConnections.get(userId);
  if (!set) return 0;
  for (const sid of set) {
    if (!io.sockets.sockets.has(sid)) {
      set.delete(sid);
    }
  }
  if (set.size === 0) {
    userConnections.delete(userId);
    return 0;
  }
  return set.size;
};

const addUserConnection = (userId, socketId) => {
  let set = userConnections.get(userId);
  if (!set) {
    set = new Set();
    userConnections.set(userId, set);
  }
  set.add(socketId);
};

const removeUserConnection = (userId, socketId) => {
  const set = userConnections.get(userId);
  if (!set) return;
  set.delete(socketId);
  if (set.size === 0) {
    userConnections.delete(userId);
  }
};

const isValidWbAction = (action) => {
  if (!action || typeof action !== 'object' || Array.isArray(action)) {
    return false;
  }
  try {
    const serialized = JSON.stringify(action);
    if (!serialized || Buffer.byteLength(serialized, 'utf8') > MAX_WB_ACTION_BYTES) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
};

const isValidUndoId = (id) =>
  (typeof id === 'string' && id.trim().length > 0 && id.length <= 128) ||
  (typeof id === 'number' && Number.isFinite(id));

const canManageMeeting = (role) => role === 'TEACHER' || role === 'ADMIN';

export const hasActiveVideoSession = (sessionId) => {
  const session = videoSessions.get(sessionId);
  return !!session && session.status === 'ACTIVE';
};

const getParticipantList = (session) => Array.from(session.participants.values());

const forceLeaveSocket = (io, targetSocketId, sessionId, reason) => {
  const targetSocket = io.sockets.sockets.get(targetSocketId);
  if (targetSocket) {
    targetSocket.emit('forced_leave', { session_id: sessionId, reason });
    targetSocket.leave(sessionId);
  }
};

const endVideoSession = (io, sessionId, endedBy) => {
  const session = videoSessions.get(sessionId);
  if (!session || session.status === 'ENDED') return;

  session.status = 'ENDED';
  session.ended_at = new Date();

  io.to(sessionId).emit('meeting_ended', {
    session_id: sessionId,
    ended_by: endedBy,
    message: 'The meeting has been ended by the host'
  });

  for (const [sockId] of session.participants.entries()) {
    const sock = io.sockets.sockets.get(sockId);
    if (sock) sock.leave(sessionId);
  }
  session.participants.clear();
  session.host_socket_id = null;
};

const removeVideoParticipant = (io, socket, opts = {}) => {
  for (const [sessionId, session] of videoSessions.entries()) {
    if (!session.participants.has(socket.id)) continue;

    const participant = session.participants.get(socket.id);
    session.participants.delete(socket.id);
    socket.leave(sessionId);

    // If the host leaves without ending, transfer host to another teacher/admin
    // still in the room; otherwise keep session active for remaining students
    // until a teacher ends it (students cannot end).
    if (session.host_socket_id === socket.id) {
      const nextHost = getParticipantList(session).find((p) => canManageMeeting(p.role));
      if (nextHost) {
        session.host_socket_id = nextHost.socket_id;
        session.host_user_id = nextHost.user_id;
        session.host_role = nextHost.role;
        io.to(sessionId).emit('host_changed', {
          host_user_id: nextHost.user_id,
          host_socket_id: nextHost.socket_id
        });
      } else if (opts.endIfHostLeaves) {
        endVideoSession(io, sessionId, { user_id: participant.user_id, user_name: participant.user_name });
        return sessionId;
      } else {
        session.host_socket_id = null;
      }
    }

    if (session.status === 'ACTIVE') {
      io.to(sessionId).emit('participant_left', {
        socket_id: socket.id,
        user_id: participant.user_id,
        participants: getParticipantList(session)
      });
    }

    // Keep ENDED sessions in the map so rejoins are rejected.
    // Active empty sessions without a host can be cleaned later.
    if (session.status === 'ACTIVE' && session.participants.size === 0 && !session.host_socket_id) {
      // Leave a short-lived empty active session only if never hosted — delete.
      videoSessions.delete(sessionId);
    }
    return sessionId;
  }
  return null;
};

const removeWhiteboardParticipant = async (io, socket) => {
  const results = await removeSocketFromAllWhiteboards(socket.id);
  for (const res of results) {
    if (!res.empty) {
      io.to(`wb_${res.sessionId}`).emit('wb_user_left', {
        socket_id: socket.id,
        participant_count: res.participant_count
      });
    }
  }
};

export const handleVideoChat = (io) => {
  // Enforce per-user concurrent socket cap after socketAuthMiddleware populates socket.user.
  io.use((socket, next) => {
    const userId = socket.user?.user_id;
    if (!userId) return next(new Error('Authentication required'));
    const activeCount = pruneAndCountUserConnections(io, userId);
    if (activeCount >= MAX_CONNECTIONS_PER_USER) {
      return next(new Error('Too many concurrent connections'));
    }
    return next();
  });

  io.on('connection', (socket) => {
    // `io.use(socketAuthMiddleware)` guarantees socket.user is populated
    // before any connection handler runs - never trust client-sent
    // user_id/user_name for identity, only socket.user.
    const { user_id, name: user_name, role } = socket.user;
    addUserConnection(user_id, socket.id);

    const rateBuckets = new Map();
    const allowSocketEvent = (bucket, maxEvents, windowMs) => {
      const now = Date.now();
      const entry = rateBuckets.get(bucket);
      if (!entry || now > entry.resetAt) {
        rateBuckets.set(bucket, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (entry.count >= maxEvents) {
        return false;
      }
      entry.count += 1;
      return true;
    };

    console.log(`Socket connected: ${socket.id} (${user_name})`);

    socket.on('join_video_session', async ({ session_id, room_type } = {}) => {
      if (!session_id || typeof session_id !== 'string') return;
      if (!allowSocketEvent('join', JOIN_MAX_PER_MIN, 60 * 1000)) {
        socket.emit('join_rejected', { session_id, reason: 'Too many room join attempts. Please wait a moment.' });
        return;
      }

      let session = videoSessions.get(session_id);

      // Ended meetings cannot be rejoined — a new session_id must be created.
      if (session?.status === 'ENDED') {
        socket.emit('join_rejected', {
          session_id,
          reason: 'This meeting has ended. Create or join a new session.'
        });
        return;
      }

      if (!session) {
        // Check DB for a pre-created LiveSession (Teacher CLASSROOM or Student STUDY_ROOM)
        const dbLive = await LiveSession.findOne({ session_id });
        if (dbLive && dbLive.status === 'ENDED') {
          socket.emit('join_rejected', {
            session_id,
            reason: 'This session has already ended.'
          });
          return;
        }

        const isStudyRoom = room_type === 'STUDY_ROOM' || dbLive?.room_type === 'STUDY_ROOM';
        if (!canManageMeeting(role) && !isStudyRoom) {
          socket.emit('join_rejected', {
            session_id,
            reason: 'No active classroom found with this ID. Wait for a teacher to start it, or create a Student Study Room.'
          });
          return;
        }

        if (dbLive && dbLive.status === 'SCHEDULED') {
          dbLive.status = 'ACTIVE';
          await dbLive.save();
        }

        session = {
          status: 'ACTIVE',
          room_type: isStudyRoom ? 'STUDY_ROOM' : 'CLASSROOM',
          host_user_id: dbLive?.host_id || user_id,
          host_socket_id: socket.id,
          host_role: dbLive?.host_role || role,
          participants: new Map(),
          created_at: new Date(),
          ended_at: null
        };
        videoSessions.set(session_id, session);
      }

      if (!session.participants.has(socket.id) && session.participants.size >= MAX_VIDEO_PARTICIPANTS) {
        socket.emit('join_rejected', {
          session_id,
          reason: 'This session has reached its maximum participant capacity.'
        });
        return;
      }

      // Record attendance in LiveSession if it exists in DB
      try {
        const dbLive = await LiveSession.findOne({ session_id });
        if (dbLive) {
          const alreadyAttended = dbLive.attendees.some((a) => a.user_id === user_id);
          if (!alreadyAttended) {
            dbLive.attendees.push({ user_id, name: user_name, role, joined_at: new Date() });
            await dbLive.save();
            if (role === 'STUDENT') {
              await awardPoints(user_id, 10, 'Joined live learning session');
            }
          }
        }
      } catch (err) {
        console.error('LiveSession attendance update failed:', err.message);
      }

      socket.join(session_id);

      session.participants.set(socket.id, {
        socket_id: socket.id,
        user_id,
        user_name,
        role,
        is_host: session.host_user_id === user_id,
        is_audio_on: true,
        is_video_on: true,
        is_sharing_screen: false,
        joined_at: new Date()
      });

      // If host rejoined after disconnect, restore host socket.
      if (session.host_user_id === user_id) {
        session.host_socket_id = socket.id;
      }

      const participants = getParticipantList(session);

      io.to(session_id).emit('participant_joined', {
        socket_id: socket.id,
        user_id,
        user_name,
        participants
      });

      socket.emit('session_joined', {
        session_id,
        participants,
        host_user_id: session.host_user_id,
        status: session.status,
        is_host: session.host_user_id === user_id
      });

      console.log(`User ${user_name} joined session ${session_id}`);
    });

    socket.on('leave_video_session', () => {
      removeVideoParticipant(io, socket);
    });

    // Host (teacher/admin for classrooms, or room creator for study rooms) ends the meeting.
    socket.on('end_video_session', async ({ session_id }) => {
      const session = videoSessions.get(session_id);
      if (!session || session.status !== 'ACTIVE') {
        socket.emit('action_rejected', { reason: 'Meeting is not active' });
        return;
      }
      const isRoomHost = session.host_user_id === user_id || role === 'ADMIN';
      if (!isRoomHost) {
        socket.emit('action_rejected', { reason: 'Only the session host can end the meeting' });
        return;
      }
      endVideoSession(io, session_id, { user_id, user_name });
      await LiveSession.updateOne(
        { session_id },
        { $set: { status: 'ENDED', ended_at: new Date() } }
      ).catch(() => {});
      console.log(`Meeting ${session_id} ended by ${user_name}`);
    });

    // Host removes any participant from the meeting.
    socket.on('remove_participant', ({ session_id, target_socket_id }) => {
      const session = videoSessions.get(session_id);
      if (!session || session.status !== 'ACTIVE' || !target_socket_id) return;
      if (session.host_user_id !== user_id && role !== 'ADMIN') {
        socket.emit('action_rejected', { reason: 'Only the session host can remove participants' });
        return;
      }
      if (target_socket_id === socket.id) {
        socket.emit('action_rejected', { reason: 'Cannot remove yourself — leave or end the meeting instead' });
        return;
      }

      const target = session.participants.get(target_socket_id);
      if (!target) return;

      session.participants.delete(target_socket_id);
      forceLeaveSocket(io, target_socket_id, session_id, 'removed_by_host');

      io.to(session_id).emit('participant_left', {
        socket_id: target_socket_id,
        user_id: target.user_id,
        participants: getParticipantList(session),
        removed: true
      });

      console.log(`User ${target.user_name} removed from ${session_id} by ${user_name}`);
    });

    // WebRTC signaling relay. Only relayed if the sender has actually
    // joined the session room it claims to be signaling for, preventing a
    // socket from blindly targeting an arbitrary socket id it doesn't share
    // a session with.
    socket.on('send_offer', ({ session_id, target_socket_id, offer }) => {
      if (!session_id || !socket.rooms.has(session_id)) return;
      const session = videoSessions.get(session_id);
      if (!session || session.status !== 'ACTIVE') return;
      io.to(target_socket_id).emit('receive_offer', {
        from_socket_id: socket.id,
        offer
      });
    });

    socket.on('send_answer', ({ session_id, target_socket_id, answer }) => {
      if (!session_id || !socket.rooms.has(session_id)) return;
      const session = videoSessions.get(session_id);
      if (!session || session.status !== 'ACTIVE') return;
      io.to(target_socket_id).emit('receive_answer', {
        from_socket_id: socket.id,
        answer
      });
    });

    socket.on('send_ice_candidate', ({ session_id, target_socket_id, candidate }) => {
      if (!session_id || !socket.rooms.has(session_id)) return;
      const session = videoSessions.get(session_id);
      if (!session || session.status !== 'ACTIVE') return;
      io.to(target_socket_id).emit('receive_ice_candidate', {
        from_socket_id: socket.id,
        candidate
      });
    });

    socket.on('toggle_audio', ({ is_audio_on }) => {
      for (const [sessionId, session] of videoSessions.entries()) {
        if (session.participants.has(socket.id)) {
          session.participants.get(socket.id).is_audio_on = is_audio_on;
          io.to(sessionId).emit('participant_audio_toggled', { socket_id: socket.id, is_audio_on });
          break;
        }
      }
    });

    socket.on('toggle_video', ({ is_video_on }) => {
      for (const [sessionId, session] of videoSessions.entries()) {
        if (session.participants.has(socket.id)) {
          session.participants.get(socket.id).is_video_on = is_video_on;
          io.to(sessionId).emit('participant_video_toggled', { socket_id: socket.id, is_video_on });
          break;
        }
      }
    });

    socket.on('toggle_screen_share', ({ is_sharing_screen }) => {
      for (const [sessionId, session] of videoSessions.entries()) {
        if (session.participants.has(socket.id)) {
          session.participants.get(socket.id).is_sharing_screen = is_sharing_screen;
          io.to(sessionId).emit('participant_screen_share_toggled', { socket_id: socket.id, is_sharing_screen });
          break;
        }
      }
    });

    // ===== POLL ROOMS =====
    socket.on('join_poll_room', async (payload = {}) => {
      const poll_id = typeof payload?.poll_id === 'string' ? payload.poll_id.trim() : '';
      if (!poll_id) return;
      if (!allowSocketEvent('join', JOIN_MAX_PER_MIN, 60 * 1000)) {
        socket.emit('poll_error', { error: 'Too many room join attempts. Please wait a moment.' });
        return;
      }

      try {
        const poll = await Poll.findOne({ poll_id });
        if (!poll) {
          socket.emit('poll_error', { error: 'Poll not found' });
          return;
        }

        const allowed = await canAccessPoll(poll, socket.data?.user || socket.user);
        if (!allowed) {
          socket.emit('poll_error', { error: 'Not authorized to join this poll room' });
          return;
        }

        socket.join(`poll_${poll_id}`);
      } catch (error) {
        console.error('join_poll_room error:', error);
        socket.emit('poll_error', { error: 'Failed to join poll room' });
      }
    });

    socket.on('leave_poll_room', (payload = {}) => {
      const poll_id = typeof payload?.poll_id === 'string' ? payload.poll_id.trim() : '';
      if (!poll_id) return;
      socket.leave(`poll_${poll_id}`);
    });

    // ===== SESSION CHAT EVENTS =====
    socket.on('join_chat_room', async (payload = {}) => {
      const session_id = typeof payload?.session_id === 'string' ? payload.session_id.trim() : '';
      if (!session_id) return;
      if (!allowSocketEvent('join', JOIN_MAX_PER_MIN, 60 * 1000)) {
        socket.emit('chat_error', { error: 'Too many room join attempts. Please wait a moment.' });
        return;
      }

      try {
        const user = socket.data?.user || socket.user;
        const wbSession = await WhiteboardSession.findOne({ session_id }, { _id: 0, course_id: 1, created_by: 1 });
        if (wbSession) {
          const allowed = await canAccessCourseScope(wbSession.course_id, wbSession.created_by, user);
          if (!allowed) {
            socket.emit('chat_error', { error: 'Not authorized to join this chat room' });
            return;
          }
          socket.join(`chat_${session_id}`);
          return;
        }

        const liveSession = await LiveSession.findOne({ session_id }, { _id: 0, status: 1, course_id: 1, host_id: 1 });
        if (liveSession) {
          const allowed = await canAccessCourseScope(liveSession.course_id, liveSession.host_id, user);
          if (!allowed) {
            socket.emit('chat_error', { error: 'Not authorized to join this chat room' });
            return;
          }
          socket.join(`chat_${session_id}`);
          return;
        }

        const activeVideo = videoSessions.get(session_id);
        if (!activeVideo || !activeVideo.participants.has(socket.id)) {
          socket.emit('chat_error', { error: 'Session not found or not joined' });
          return;
        }

        socket.join(`chat_${session_id}`);
      } catch (error) {
        console.error('join_chat_room error:', error);
        socket.emit('chat_error', { error: 'Failed to join chat room' });
      }
    });

    socket.on('leave_chat_room', (payload = {}) => {
      const session_id = typeof payload?.session_id === 'string' ? payload.session_id.trim() : '';
      if (!session_id) return;
      socket.leave(`chat_${session_id}`);
    });

    // ===== WHITEBOARD EVENTS =====
    socket.on('wb_join', async (payload = {}) => {
      const session_id = typeof payload?.session_id === 'string' ? payload.session_id.trim() : '';
      if (!session_id) return;
      if (!allowSocketEvent('join', JOIN_MAX_PER_MIN, 60 * 1000)) {
        socket.emit('wb_error', { message: 'Too many room join attempts. Please wait a moment.' });
        return;
      }

      try {
        const dbSession = await WhiteboardSession.findOne({ session_id });
        if (!dbSession || !dbSession.is_active) {
          socket.emit('wb_error', { message: 'This whiteboard session is not available' });
          return;
        }

        const allowed = await canAccessCourseScope(
          dbSession.course_id,
          dbSession.created_by,
          socket.data?.user || socket.user
        );
        if (!allowed) {
          socket.emit('wb_error', { message: 'Not authorized to join this whiteboard session' });
          return;
        }

        const isOwner = dbSession.created_by === user_id || role === 'ADMIN';
        let participant = dbSession.participants.find((p) => p.user_id === user_id);

        if (!participant) {
          dbSession.participants.push({ user_id, name: user_name, can_draw: isOwner });
          await dbSession.save();
          participant = dbSession.participants[dbSession.participants.length - 1];
        } else if (isOwner && !participant.can_draw) {
          participant.can_draw = true;
          await dbSession.save();
        }

        const canDraw = isOwner || !!participant.can_draw;
        const joinResult = initOrJoinWhiteboard(
          session_id,
          dbSession.actions,
          socket.id,
          { user_id, name: user_name, can_draw: canDraw },
          MAX_WB_PARTICIPANTS
        );

        if (!joinResult.ok) {
          socket.emit('wb_error', { message: joinResult.reason });
          return;
        }

        const room = `wb_${session_id}`;
        socket.join(room);

        socket.emit('wb_state_sync', joinResult.state);

        io.to(room).emit('wb_user_joined', {
          user_id,
          user_name,
          socket_id: socket.id,
          participant_count: joinResult.state.participant_count
        });

        console.log(`User ${user_name} joined whiteboard ${session_id}`);
      } catch (error) {
        console.error('wb_join error:', error.message);
        socket.emit('wb_error', { message: 'Failed to join whiteboard session' });
      }
    });

    socket.on('wb_leave', async ({ session_id }) => {
      if (!session_id) return;
      socket.leave(`wb_${session_id}`);

      const res = await leaveWhiteboardSocket(session_id, socket.id);
      if (res.left && !res.empty) {
        io.to(`wb_${session_id}`).emit('wb_user_left', {
          socket_id: socket.id,
          participant_count: res.participant_count
        });
      }
    });

    socket.on('wb_draw', ({ session_id, action } = {}) => {
      if (typeof session_id !== 'string' || !session_id.trim() || !canSocketDraw(session_id, socket.id)) return;
      if (!allowSocketEvent('wb_draw', WB_DRAW_MAX_PER_SEC, 1000)) {
        socket.emit('wb_error', { message: 'Drawing rate limit exceeded. Slow down slightly.' });
        return;
      }
      if (!isValidWbAction(action)) {
        socket.emit('wb_error', { message: 'Invalid or oversized whiteboard action.' });
        return;
      }

      if (recordDrawAction(session_id, action)) {
        io.to(`wb_${session_id}`).emit('wb_draw', { action });
      }
    });

    socket.on('wb_undo', ({ session_id, undone_action_id } = {}) => {
      if (typeof session_id !== 'string' || !session_id.trim() || !canSocketDraw(session_id, socket.id)) return;
      if (!allowSocketEvent('wb_draw', WB_DRAW_MAX_PER_SEC, 1000)) {
        socket.emit('wb_error', { message: 'Drawing rate limit exceeded. Slow down slightly.' });
        return;
      }
      if (!isValidUndoId(undone_action_id)) {
        socket.emit('wb_error', { message: 'Invalid undo action identifier.' });
        return;
      }
      undoWhiteboardAction(session_id, undone_action_id);
      io.to(`wb_${session_id}`).emit('wb_undo', { undone_action_id });
    });

    socket.on('wb_redo', ({ session_id, action } = {}) => {
      if (typeof session_id !== 'string' || !session_id.trim() || !canSocketDraw(session_id, socket.id)) return;
      if (!allowSocketEvent('wb_draw', WB_DRAW_MAX_PER_SEC, 1000)) {
        socket.emit('wb_error', { message: 'Drawing rate limit exceeded. Slow down slightly.' });
        return;
      }
      if (!isValidWbAction(action)) {
        socket.emit('wb_error', { message: 'Invalid or oversized whiteboard action.' });
        return;
      }
      redoWhiteboardAction(session_id, action);
      io.to(`wb_${session_id}`).emit('wb_redo', { action });
    });

    socket.on('wb_clear', ({ session_id } = {}) => {
      if (typeof session_id !== 'string' || !session_id.trim() || !canSocketDraw(session_id, socket.id)) return;
      if (!allowSocketEvent('wb_draw', WB_DRAW_MAX_PER_SEC, 1000)) return;
      clearWhiteboardActions(session_id);
      io.to(`wb_${session_id}`).emit('wb_clear', {});
    });

    socket.on('wb_save', async ({ session_id } = {}) => {
      if (typeof session_id !== 'string' || !session_id.trim() || !canSocketDraw(session_id, socket.id)) return;
      if (!allowSocketEvent('wb_draw', WB_DRAW_MAX_PER_SEC, 1000)) return;
      const actionsCount = await saveWhiteboardNow(session_id);
      if (actionsCount === null) return;

      socket.emit('wb_saved', {
        session_id,
        timestamp: new Date().toISOString(),
        actions_count: actionsCount
      });
    });

    socket.on('disconnect', async () => {
      console.log(`Socket disconnected: ${socket.id} (${user_name})`);
      rateBuckets.clear();
      removeUserConnection(user_id, socket.id);
      removeVideoParticipant(io, socket);
      await removeWhiteboardParticipant(io, socket);
    });
  });
};

// Cleans up whiteboard sessions with no activity for 10+ minutes and ended
// video sessions older than 1 hour. Set up once at module load - not
// per-connection - so it doesn't spawn a new uncleared interval for every
// socket that ever connects.
setInterval(async () => {
  const now = new Date();
  const cleanedIds = await cleanupInactiveWhiteboards(10 * 60 * 1000);
  for (const sessionId of cleanedIds) {
    console.log(`Whiteboard session ${sessionId} cleaned up (inactive)`);
  }
  for (const [sessionId, session] of videoSessions.entries()) {
    if (session.status === 'ENDED' && session.ended_at && now - session.ended_at > ENDED_SESSION_TTL_MS) {
      videoSessions.delete(sessionId);
    }
  }
}, 10 * 60 * 1000).unref();

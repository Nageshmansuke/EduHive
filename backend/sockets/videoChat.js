import LiveSession from '../models/LiveSession.js';
import { awardPoints } from '../utils/gamification.js';
import { canAccessScope } from '../services/accessService.js';
import { getSessionMeta, roomTag } from '../services/chatService.js';
import { getRoomStore } from '../services/roomStore.js';
import { invalidateTags } from '../utils/cache.js';
import { log } from '../utils/logger.js';
import { LIMITS, isId, safeOn } from './helpers.js';

/**
 * Video rooms and WebRTC signalling.
 *
 * The server never touches audio or video. It decides who may be in a room and
 * passes small JSON messages (offer, answer, ICE candidates) between members.
 */
const LIVE_SESSION_POINTS = 10;
const MAX_SIGNAL_BYTES = 64 * 1024;
const isStaff = (role) => role === 'TEACHER' || role === 'ADMIN';
const room = (sessionId) => `video_${sessionId}`;

/** End a session for everyone. Used by the socket event and by the REST endpoint. */
export const endLiveSession = async (io, sessionId, endedBy) => {
  await LiveSession.updateOne(
    { session_id: sessionId, status: { $ne: 'ENDED' } },
    { $set: { status: 'ENDED', ended_at: new Date() } }
  );
  invalidateTags(roomTag(sessionId));
  await getRoomStore().endRoom(sessionId);
  io.to(room(sessionId)).emit('meeting_ended', {
    session_id: sessionId,
    ended_by: { user_id: endedBy.user_id, user_name: endedBy.name },
    message: 'The meeting has been ended by the host'
  });
  io.in(room(sessionId)).socketsLeave(room(sessionId));
};

/** Drop entries whose socket no longer exists on any instance (e.g. a server was killed). */
const pruneGhosts = async (io, sessionId) => {
  const store = getRoomStore();
  const [participants, sockets] = await Promise.all([
    store.listParticipants(sessionId),
    io.in(room(sessionId)).fetchSockets()
  ]);
  const alive = new Set(sockets.map((s) => s.id));
  for (const p of participants) {
    if (!alive.has(p.socket_id)) await store.removeParticipant(sessionId, p.socket_id);
  }
};

const leaveVideo = async (io, socket) => {
  const sessionId = socket.data.videoSession;
  if (!sessionId) return;
  socket.data.videoSession = null;
  socket.leave(room(sessionId));

  const store = getRoomStore();
  const left = await store.removeParticipant(sessionId, socket.id);
  if (!left) return;

  const participants = await store.listParticipants(sessionId);
  io.to(room(sessionId)).emit('participant_left', { socket_id: socket.id, user_id: left.user_id, participants });

  // Host gone (and not still present in another tab): hand over to another teacher
  // if there is one. Otherwise the host keeps the role and gets it back on rejoin.
  const meta = await store.getRoom(sessionId);
  if (meta?.host_user_id === left.user_id && !participants.some((p) => p.user_id === left.user_id)) {
    const next = participants.find((p) => isStaff(p.role));
    if (next) {
      await store.setHost(sessionId, next.user_id, next.role);
      io.to(room(sessionId)).emit('host_changed', { host_user_id: next.user_id, host_socket_id: next.socket_id });
    }
  }
};

/** Take a user out of a room without banning them (they left the study group). */
export const removeUserFromRoom = async (io, sessionId, userId) => {
  const store = getRoomStore();
  for (const p of await store.listParticipants(sessionId)) {
    if (p.user_id !== userId) continue;
    await store.removeParticipant(sessionId, p.socket_id);
    io.to(p.socket_id).emit('forced_leave', { session_id: sessionId, reason: 'left_group' });
    io.in(p.socket_id).socketsLeave(room(sessionId));
    io.to(room(sessionId)).emit('participant_left', { socket_id: p.socket_id, user_id: userId, participants: await store.listParticipants(sessionId) });
  }
};

export const registerVideoHandlers = (io, socket, allow) => {
  const { user_id, name: user_name, role } = socket.data.user;
  const store = getRoomStore();

  safeOn(socket, 'join_video_session', async ({ session_id }) => {
    if (!isId(session_id)) return;
    const reject = (reason) => socket.emit('join_rejected', { session_id, reason });
    if (!allow('join', LIMITS.joinsPerMinute, 60_000)) return reject('Too many room join attempts. Please wait a moment.');

    // The database decides what this session is; nothing about it is taken from the client.
    const session = await getSessionMeta(session_id);
    if (!session || session.kind !== 'video') return reject('No session found with this ID.');
    if (session.status === 'ENDED') return reject('This session has already ended.');
    if (!(await canAccessScope(session, socket.data.user))) {
      return reject(session.group_id ? 'This call is only open to members of the study group.' : 'This session is only open to people in the course.');
    }
    if (await store.isKicked(session_id, user_id)) return reject('The host removed you from this session.');

    const isOwner = session.owner_id === user_id;
    let meta = await store.getRoom(session_id);
    if (meta?.status === 'ENDED') return reject('This session has already ended.');
    if (!meta && !session.started && session.room_type === 'CLASSROOM' && !isOwner && !isStaff(role)) {
      return reject('The teacher has not started this classroom yet.');
    }

    if (socket.data.videoSession && socket.data.videoSession !== session_id) await leaveVideo(io, socket);

    // Join the Socket.IO room first so pruneGhosts() on another instance never
    // mistakes this new participant for a dead one.
    socket.join(room(session_id));
    socket.data.videoSession = session_id;
    await pruneGhosts(io, session_id);

    const me = {
      socket_id: socket.id, user_id, user_name, role,
      is_host: false, is_audio_on: true, is_video_on: true, is_sharing_screen: false,
      joined_at: new Date().toISOString()
    };
    let outcome = 'gone';
    for (let i = 0; i < 3 && outcome === 'gone'; i += 1) {
      // Create-if-absent is atomic: two people joining first at the same moment
      // both end up in one room. Retried because the last person leaving can
      // delete the room between these two calls.
      meta = await store.createIfAbsent(session_id, {
        room_type: session.room_type, host_user_id: session.owner_id, host_role: session.host_role
      });
      if (meta.status === 'ENDED') break;
      outcome = await store.addParticipant(session_id, socket.id, me, LIMITS.videoParticipants);
    }
    if (outcome !== 'ok') {
      socket.leave(room(session_id));
      socket.data.videoSession = null;
      return reject(outcome === 'full' ? 'This session has reached its maximum participant capacity.' : 'This session has already ended.');
    }

    // The original owner takes the host role back when they return.
    if (isOwner && meta.host_user_id !== user_id) {
      await store.setHost(session_id, user_id, role);
      meta = { ...meta, host_user_id: user_id };
      socket.to(room(session_id)).emit('host_changed', { host_user_id: user_id, host_socket_id: socket.id });
    }

    // Same user already in the room: an old tab, or the dead connection from
    // before a network drop. The newest connection wins.
    for (const p of await store.listParticipants(session_id)) {
      if (p.user_id !== user_id || p.socket_id === socket.id) continue;
      await store.removeParticipant(session_id, p.socket_id);
      io.to(p.socket_id).emit('forced_leave', { session_id, reason: 'joined_elsewhere' });
      io.in(p.socket_id).socketsLeave(room(session_id));
      socket.to(room(session_id)).emit('participant_left', {
        socket_id: p.socket_id, user_id, participants: await store.listParticipants(session_id)
      });
    }

    if (!socket.connected) return leaveVideo(io, socket); // dropped while we were awaiting

    const participants = (await store.listParticipants(session_id))
      .map((p) => ({ ...p, is_host: p.user_id === meta.host_user_id }));
    // The newcomer sends the offers; existing members wait. One fixed initiator
    // per pair means two peers never offer to each other at once ("glare").
    socket.to(room(session_id)).emit('participant_joined', { socket_id: socket.id, user_id, user_name, participants });
    socket.emit('session_joined', {
      session_id, participants, host_user_id: meta.host_user_id, status: 'ACTIVE', is_host: meta.host_user_id === user_id
    });

    if (session.status === 'SCHEDULED' || (!session.started && (isOwner || isStaff(role)))) {
      await LiveSession.updateOne({ session_id, status: { $ne: 'ENDED' } }, { $set: { status: 'ACTIVE', started_at: new Date() } });
      invalidateTags(roomTag(session_id));
    }

    // Attendance: the filter makes the first join the only one that counts.
    const attended = await LiveSession.updateOne(
      { session_id, 'attendees.user_id': { $ne: user_id } },
      { $push: { attendees: { user_id, name: user_name, role, joined_at: new Date() } } }
    );
    // Teacher-led only: students could otherwise open study rooms endlessly for points.
    if (attended.modifiedCount === 1 && session.room_type === 'CLASSROOM') {
      await awardPoints(user_id, LIVE_SESSION_POINTS, 'Joined live classroom');
    }
    return undefined;
  });

  safeOn(socket, 'leave_video_session', () => leaveVideo(io, socket));

  const requireHost = async (session_id, action) => {
    const meta = isId(session_id) ? await store.getRoom(session_id) : null;
    if (!meta || meta.status !== 'ACTIVE') {
      socket.emit('action_rejected', { reason: 'Meeting is not active' });
      return false;
    }
    if (meta.host_user_id !== user_id && role !== 'ADMIN') {
      socket.emit('action_rejected', { reason: `Only the session host can ${action}` });
      return false;
    }
    return true;
  };

  safeOn(socket, 'end_video_session', async ({ session_id }) => {
    if (await requireHost(session_id, 'end the meeting')) await endLiveSession(io, session_id, socket.data.user);
  });

  safeOn(socket, 'remove_participant', async ({ session_id, target_socket_id }) => {
    if (!isId(target_socket_id) || !(await requireHost(session_id, 'remove participants'))) return;
    if (target_socket_id === socket.id) {
      socket.emit('action_rejected', { reason: 'Cannot remove yourself - leave or end the meeting instead' });
      return;
    }
    const target = await store.getParticipant(session_id, target_socket_id);
    if (!target) return;
    await store.kick(session_id, target.user_id); // cannot simply rejoin
    await store.removeParticipant(session_id, target_socket_id);
    io.to(target_socket_id).emit('forced_leave', { session_id, reason: 'removed_by_host' });
    io.in(target_socket_id).socketsLeave(room(session_id));
    io.to(room(session_id)).emit('participant_left', {
      socket_id: target_socket_id, user_id: target.user_id, removed: true,
      participants: await store.listParticipants(session_id)
    });
  });

  // Signalling is relayed only between two current members of the same room.
  // `target_socket_id` is a Socket.IO room name, so an unchecked value could
  // address any user or any room on the server.
  const relay = (inEvent, outEvent, field) => {
    safeOn(socket, inEvent, async (payload) => {
      const { session_id, target_socket_id } = payload;
      const data = payload[field];
      if (!isId(session_id) || !isId(target_socket_id) || !data || typeof data !== 'object') return;
      if (socket.data.videoSession !== session_id) return;
      if (!allow('signal', LIMITS.signalsPerSecond, 1000)) return;
      if (JSON.stringify(data).length > MAX_SIGNAL_BYTES) return;
      if (!(await store.getParticipant(session_id, target_socket_id))) return;
      io.to(target_socket_id).emit(outEvent, { from_socket_id: socket.id, from_user_name: user_name, [field]: data });
    });
  };
  relay('send_offer', 'receive_offer', 'offer');
  relay('send_answer', 'receive_answer', 'answer');
  relay('send_ice_candidate', 'receive_ice_candidate', 'candidate');

  const toggle = (inEvent, outEvent, field) => {
    safeOn(socket, inEvent, async (payload) => {
      const sessionId = socket.data.videoSession;
      if (!sessionId || typeof payload[field] !== 'boolean' || !allow('toggle', 20, 1000)) return;
      if (!(await store.updateParticipant(sessionId, socket.id, { [field]: payload[field] }))) return;
      io.to(room(sessionId)).emit(outEvent, { socket_id: socket.id, [field]: payload[field] });
    });
  };
  toggle('toggle_audio', 'participant_audio_toggled', 'is_audio_on');
  toggle('toggle_video', 'participant_video_toggled', 'is_video_on');
  toggle('toggle_screen_share', 'participant_screen_share_toggled', 'is_sharing_screen');

  return () => leaveVideo(io, socket).catch((err) => log.error('video leave failed', { error: err.message }));
};

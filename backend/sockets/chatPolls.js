import Poll from '../models/Poll.js';
import { canAccessPoll } from '../services/accessService.js';
import { authorizeChat } from '../services/chatService.js';
import { AppError } from '../utils/errors.js';
import { LIMITS, isId, safeOn } from './helpers.js';

const MAX_POLL_ROOMS = 100;
const TOO_FAST = 'Too many room join attempts. Please wait a moment.';

/** Distinct users in a chat room, across all instances. */
const emitPresence = async (io, sessionId) => {
  const sockets = await io.in(`chat_${sessionId}`).fetchSockets();
  const online = new Set(sockets.map((s) => s.data.user?.user_id)).size;
  io.to(`chat_${sessionId}`).emit('chat_presence', { session_id: sessionId, online });
};

export const registerChatAndPollHandlers = (io, socket, allow) => {
  const { user } = socket.data;

  safeOn(socket, 'join_chat_room', async ({ session_id }, ack) => {
    if (!isId(session_id)) return ack({ ok: false, error: 'Invalid session' });
    const fail = (error) => {
      socket.emit('chat_error', { error });
      return ack({ ok: false, error });
    };
    if (!allow('join', LIMITS.joinsPerMinute, 60_000)) return fail(TOO_FAST);
    try {
      await authorizeChat(session_id, user);
    } catch (err) {
      if (err instanceof AppError) return fail(err.message);
      throw err;
    }
    socket.join(`chat_${session_id}`);
    socket.data.chatRooms = [...new Set([...(socket.data.chatRooms || []), session_id])];
    // The ack is the client's signal that it is subscribed. It loads history only
    // after this, so no message can fall between "history" and "live".
    ack({ ok: true });
    return emitPresence(io, session_id);
  });

  safeOn(socket, 'leave_chat_room', async ({ session_id }) => {
    if (!isId(session_id)) return;
    socket.leave(`chat_${session_id}`);
    socket.data.chatRooms = (socket.data.chatRooms || []).filter((id) => id !== session_id);
    await emitPresence(io, session_id);
  });

  safeOn(socket, 'join_poll_rooms', async ({ poll_ids }, ack) => {
    const ids = Array.isArray(poll_ids) ? poll_ids.filter(isId).slice(0, MAX_POLL_ROOMS) : [];
    if (!ids.length || !allow('join', LIMITS.joinsPerMinute, 60_000)) return ack({ ok: false });
    const polls = await Poll.find({ poll_id: { $in: ids } }, { _id: 0, poll_id: 1, poll_type: 1, course_id: 1, created_by: 1 }).lean();
    const joined = [];
    for (const poll of polls) {
      if (await canAccessPoll(poll, user)) {
        socket.join(`poll_${poll.poll_id}`);
        joined.push(poll.poll_id);
      }
    }
    return ack({ ok: true, joined });
  });

  safeOn(socket, 'leave_poll_rooms', ({ poll_ids }) => {
    if (Array.isArray(poll_ids)) poll_ids.filter(isId).slice(0, MAX_POLL_ROOMS).forEach((id) => socket.leave(`poll_${id}`));
  });

  return () => Promise.allSettled((socket.data.chatRooms || []).map((id) => emitPresence(io, id)));
};

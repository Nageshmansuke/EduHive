import WhiteboardSession from '../models/WhiteboardSession.js';
import { canAccessScope } from '../services/accessService.js';
import {
  joinWhiteboard, leaveWhiteboardSocket, canSocketDraw, applyWhiteboardOp, saveWhiteboardNow
} from '../services/whiteboardState.js';
import { LIMITS, isId, safeOn } from './helpers.js';
import { log } from '../utils/logger.js';

const isValidAction = (a) =>
  a && typeof a === 'object' && !Array.isArray(a) && isId(a.id)
  && Buffer.byteLength(JSON.stringify(a), 'utf8') <= LIMITS.whiteboardActionBytes;

export const registerWhiteboardHandlers = (io, socket, allow) => {
  const { user } = socket.data;
  const { user_id, name: user_name, role } = user;
  const roomOf = (id) => `wb_${id}`;
  const countOf = async (id) => (await io.in(roomOf(id)).fetchSockets()).length;

  safeOn(socket, 'wb_join', async ({ session_id }) => {
    if (!isId(session_id)) return;
    const fail = (message) => socket.emit('wb_error', { message });
    if (!allow('join', LIMITS.joinsPerMinute, 60_000)) return fail('Too many room join attempts. Please wait a moment.');

    const board = await WhiteboardSession.findOne(
      { session_id }, { _id: 0, is_active: 1, course_id: 1, group_id: 1, created_by: 1, participants: 1 }
    ).lean();
    if (!board?.is_active) return fail('This whiteboard session is not available');
    if (!(await canAccessScope({ course_id: board.course_id, group_id: board.group_id, owner_id: board.created_by }, user))) {
      return fail('Not authorized to join this whiteboard session');
    }
    if ((await countOf(session_id)) >= LIMITS.whiteboardParticipants) return fail('This whiteboard session is at full capacity');

    const isOwner = board.created_by === user_id || role === 'ADMIN';
    // In a study group everyone draws from the start; the owner can still take it away.
    const known = board.participants.find((p) => p.user_id === user_id);
    const canDraw = isOwner || (known ? Boolean(known.can_draw) : Boolean(board.group_id));
    await WhiteboardSession.updateOne(
      { session_id, 'participants.user_id': { $ne: user_id } },
      { $push: { participants: { user_id, name: user_name, can_draw: canDraw, joined_at: new Date() } } }
    );

    socket.join(roomOf(session_id));
    const actions = await joinWhiteboard(session_id, socket.id, { user_id, name: user_name, can_draw: canDraw });
    if (!socket.connected) return leaveWhiteboardSocket(session_id, socket.id);
    socket.data.boards = [...new Set([...(socket.data.boards || []), session_id])];

    const participant_count = await countOf(session_id);
    socket.emit('wb_state_sync', { actions, participant_count, can_draw: canDraw });
    return io.to(roomOf(session_id)).emit('wb_user_joined', { user_id, user_name, socket_id: socket.id, participant_count });
  });

  const leave = async (session_id) => {
    socket.leave(roomOf(session_id));
    socket.data.boards = (socket.data.boards || []).filter((id) => id !== session_id);
    if (await leaveWhiteboardSocket(session_id, socket.id)) {
      io.to(roomOf(session_id)).emit('wb_user_left', { socket_id: socket.id, participant_count: await countOf(session_id) });
    }
  };
  safeOn(socket, 'wb_leave', ({ session_id }) => (isId(session_id) ? leave(session_id) : undefined));

  const mayDraw = (session_id) => {
    if (!isId(session_id) || !canSocketDraw(session_id, socket.id)) return false;
    if (allow('wb_draw', LIMITS.drawsPerSecond, 1000)) return true;
    socket.emit('wb_error', { message: 'Drawing rate limit exceeded. Slow down slightly.' });
    return false;
  };

  for (const type of ['draw', 'redo']) {
    safeOn(socket, `wb_${type}`, ({ session_id, action }) => {
      if (!mayDraw(session_id)) return;
      if (!isValidAction(action)) {
        socket.emit('wb_error', { message: 'Invalid or oversized whiteboard action.' });
        return;
      }
      applyWhiteboardOp(session_id, { type: 'add', action });
      socket.to(roomOf(session_id)).emit(`wb_${type}`, { action });
    });
  }

  safeOn(socket, 'wb_undo', ({ session_id, undone_action_id }) => {
    if (!isId(undone_action_id) || !mayDraw(session_id)) return;
    applyWhiteboardOp(session_id, { type: 'remove', id: undone_action_id });
    socket.to(roomOf(session_id)).emit('wb_undo', { undone_action_id });
  });

  safeOn(socket, 'wb_clear', ({ session_id }) => {
    if (!mayDraw(session_id)) return;
    applyWhiteboardOp(session_id, { type: 'clear' });
    socket.to(roomOf(session_id)).emit('wb_clear', {});
  });

  safeOn(socket, 'wb_save', async ({ session_id }) => {
    if (!mayDraw(session_id)) return;
    const actions_count = await saveWhiteboardNow(session_id);
    if (actions_count !== null) socket.emit('wb_saved', { session_id, timestamp: new Date().toISOString(), actions_count });
  });

  return () => Promise.allSettled((socket.data.boards || []).map(leave))
    .then((r) => r.filter((x) => x.status === 'rejected').forEach((x) => log.error('whiteboard leave failed', { error: x.reason?.message })));
};

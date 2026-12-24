import mongoose from 'mongoose';
import SessionChat from '../models/SessionChat.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import LiveSession from '../models/LiveSession.js';
import StudyGroup from '../models/StudyGroup.js';
import { canAccessScope } from './accessService.js';
import { cached } from '../utils/cache.js';
import { AppError } from '../utils/errors.js';

export const roomTag = (sessionId) => `room:${sessionId}`;

/** What is this session, who owns it, is it still open? Cached: every message sent needs the answer. */
export const getSessionMeta = (sessionId) =>
  cached(`room:${sessionId}`, { ttlMs: 30_000, tags: [roomTag(sessionId)] }, async () => {
    if (sessionId.startsWith('group_')) {
      const group = await StudyGroup.findOne({ group_id: sessionId }, { _id: 0, creator_id: 1 }).lean();
      return group && { kind: 'group', group_id: sessionId, owner_id: group.creator_id, open: true };
    }
    const [live, board] = await Promise.all([
      LiveSession.findOne({ session_id: sessionId }, { _id: 0, title: 1, status: 1, room_type: 1, course_id: 1, group_id: 1, host_id: 1, host_role: 1, started_at: 1 }).lean(),
      WhiteboardSession.findOne({ session_id: sessionId }, { _id: 0, course_id: 1, group_id: 1, created_by: 1, is_active: 1 }).lean()
    ]);
    if (live) {
      return {
        kind: 'video', owner_id: live.host_id, host_role: live.host_role, course_id: live.course_id, group_id: live.group_id,
        room_type: live.room_type, status: live.status, started: Boolean(live.started_at), open: live.status !== 'ENDED'
      };
    }
    if (board) return { kind: 'whiteboard', owner_id: board.created_by, course_id: board.course_id, group_id: board.group_id, open: board.is_active };
    return null;
  });

/** One rule for REST and sockets: throws AppError unless `user` may use this session's chat. */
export const authorizeChat = async (sessionId, user, { requireOpen = false } = {}) => {
  const meta = await getSessionMeta(sessionId);
  if (!meta) throw new AppError('Session not found', 404);
  if (!(await canAccessScope(meta, user))) {
    throw new AppError('Not authorized to access this session chat', 403);
  }
  if (requireOpen && !meta.open) throw new AppError('This session has ended', 400);
  return meta;
};

const toPublic = (doc) => ({
  message_id: String(doc._id),
  client_message_id: doc.client_message_id || null,
  session_id: doc.session_id,
  session_type: doc.session_type,
  user_id: doc.user_id,
  user_name: doc.user_name,
  user_picture: doc.user_picture,
  message: doc.message,
  created_at: doc.created_at
});

/**
 * Store a message. If the same client_message_id was already stored (the client
 * retried because it never saw our reply) the original is returned instead.
 */
export const saveMessage = async ({ sessionId, sessionType, user, message, clientMessageId }) => {
  try {
    const doc = await SessionChat.create({
      session_id: sessionId,
      session_type: sessionType,
      user_id: user.user_id,
      user_name: user.name,
      user_picture: user.picture,
      message,
      ...(clientMessageId ? { client_message_id: clientMessageId } : {})
    });
    return { message: toPublic(doc), duplicate: false };
  } catch (err) {
    if (err.code !== 11000 || !clientMessageId) throw err;
    const original = await SessionChat.findOne({
      session_id: sessionId, user_id: user.user_id, client_message_id: clientMessageId
    }).lean();
    return { message: toPublic(original), duplicate: true };
  }
};

/**
 * Messages in display order (oldest first).
 *   default: the newest `limit`
 *   before:  the page just older than that message id ("load older")
 *   after:   everything since that ISO time (catch-up after a reconnect)
 */
export const listMessages = async (sessionId, { limit = 50, before, after } = {}) => {
  const filter = { session_id: sessionId };

  if (after) {
    const docs = await SessionChat.find({ ...filter, created_at: { $gte: new Date(after) } })
      .sort({ created_at: 1, _id: 1 }).limit(limit + 1).lean();
    return { messages: docs.slice(0, limit).map(toPublic), hasMore: docs.length > limit };
  }

  if (before) {
    const cursor = await SessionChat.findOne(
      { _id: new mongoose.Types.ObjectId(before), session_id: sessionId }, { created_at: 1 }
    ).lean();
    if (!cursor) throw new AppError('Unknown message cursor', 400);
    filter.$or = [
      { created_at: { $lt: cursor.created_at } },
      { created_at: cursor.created_at, _id: { $lt: cursor._id } }
    ];
  }

  const docs = await SessionChat.find(filter).sort({ created_at: -1, _id: -1 }).limit(limit + 1).lean();
  return { messages: docs.slice(0, limit).reverse().map(toPublic), hasMore: docs.length > limit };
};

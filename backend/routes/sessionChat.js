import express from 'express';
import SessionChat from '../models/SessionChat.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import LiveSession from '../models/LiveSession.js';
import { verifyToken } from '../middleware/auth.js';
import { canAccessCourseScope } from '../services/accessService.js';
import { hasActiveVideoSession } from '../sockets/videoChat.js';

const router = express.Router();

const MAX_MESSAGE_LENGTH = 1000;
const MAX_HISTORY_LIMIT = 500;

const authorizeSessionChat = async (sessionId, user, { requireActive = false } = {}) => {
  const wbSession = await WhiteboardSession.findOne({ session_id: sessionId }, { _id: 0, course_id: 1, created_by: 1, is_active: 1 });
  if (wbSession) {
    if (requireActive && !wbSession.is_active) {
      return { ok: false, status: 400, error: 'Whiteboard session is closed' };
    }
    const allowed = await canAccessCourseScope(wbSession.course_id, wbSession.created_by, user);
    if (!allowed) {
      return { ok: false, status: 403, error: 'Not authorized to access this session chat' };
    }
    return { ok: true };
  }

  const liveSession = await LiveSession.findOne({ session_id: sessionId }, { _id: 0, status: 1, course_id: 1, host_id: 1 });
  if (liveSession) {
    if (requireActive && liveSession.status === 'ENDED') {
      return { ok: false, status: 400, error: 'Live session has ended' };
    }
    const allowed = await canAccessCourseScope(liveSession.course_id, liveSession.host_id, user);
    if (!allowed) {
      return { ok: false, status: 403, error: 'Not authorized to access this session chat' };
    }
    return { ok: true };
  }

  if (hasActiveVideoSession(sessionId)) {
    return { ok: true };
  }

  return { ok: false, status: 404, error: 'Session not found' };
};

router.get('/:session_id', verifyToken, async (req, res, next) => {
  try {
    const auth = await authorizeSessionChat(req.params.session_id, req.user);
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const limit = Math.min(parseInt(req.query.limit, 10) || 200, MAX_HISTORY_LIMIT);
    const messages = await SessionChat.find(
      { session_id: req.params.session_id },
      { _id: 0 }
    ).sort({ created_at: 1 }).limit(limit);
    return res.status(200).json(messages);
  } catch (error) {
    return next(error);
  }
});

router.post('/', verifyToken, async (req, res, next) => {
  try {
    const { session_id, session_type, message } = req.body;
    if (!session_id || typeof session_id !== 'string' || !message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'session_id and message are required' });
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer` });
    }

    if (session_type && !['video', 'whiteboard'].includes(session_type)) {
      return res.status(400).json({ error: 'session_type must be video or whiteboard' });
    }

    const auth = await authorizeSessionChat(session_id.trim(), req.user, { requireActive: true });
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }

    const chatMsg = await SessionChat.create({
      session_id: session_id.trim(),
      session_type: session_type || 'video',
      user_id: req.user.user_id,
      user_name: req.user.name,
      user_picture: req.user.picture,
      message: message.trim()
    });

    const saved = {
      session_id: chatMsg.session_id,
      session_type: chatMsg.session_type,
      user_id: chatMsg.user_id,
      user_name: chatMsg.user_name,
      user_picture: chatMsg.user_picture,
      message: chatMsg.message,
      created_at: chatMsg.created_at
    };

    req.io.to(`chat_${session_id.trim()}`).emit('new_chat_message', saved);

    return res.status(201).json(saved);
  } catch (error) {
    return next(error);
  }
});

export default router;

import express from 'express';
import { verifyToken } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { chatLimiter } from '../middleware/rateLimiters.js';
import { asyncHandler } from '../utils/errors.js';
import { chatHistoryQuerySchema, sendChatBodySchema } from '../schemas/validation.js';
import { authorizeChat, listMessages, saveMessage } from '../services/chatService.js';

const router = express.Router();

router.get('/:session_id', verifyToken, validate({ query: chatHistoryQuerySchema }), asyncHandler(async (req, res) => {
  await authorizeChat(req.params.session_id, req.user);
  const { messages, hasMore } = await listMessages(req.params.session_id, req.query);
  res.set('X-Has-More', String(hasMore));
  return res.status(200).json(messages);
}));

// Persist first, broadcast second: anything a user sees is already in the
// database, so a crash can delay a message but cannot un-say it.
router.post('/', verifyToken, chatLimiter, validate({ body: sendChatBodySchema }), asyncHandler(async (req, res) => {
  const { session_id, message, client_message_id } = req.body;
  const meta = await authorizeChat(session_id, req.user, { requireOpen: true });

  const { message: saved, duplicate } = await saveMessage({
    sessionId: session_id,
    sessionType: meta.kind,
    user: req.user,
    message,
    clientMessageId: client_message_id
  });

  // Broadcast duplicates too: the first attempt may have died between saving and
  // broadcasting. Clients de-duplicate by message_id, so a repeat is harmless.
  req.io.to(`chat_${session_id}`).emit('new_chat_message', saved);
  return res.status(duplicate ? 200 : 201).json(saved);
}));

export default router;

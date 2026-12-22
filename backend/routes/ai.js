import express from 'express';
import multer from 'multer';
import ChatMessage from '../models/ChatMessage.js';
import SavedSummary from '../models/SavedSummary.js';
import { verifyToken } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { aiGenerationLimiter, aiPdfLimiter } from '../middleware/rateLimiters.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { aiChatBodySchema, aiSummarizeBodySchema, aiQuizBodySchema, aiPdfFieldsSchema, saveSummaryBodySchema } from '../schemas/validation.js';
import { reserveQuota, refundQuota, getUsageToday } from '../services/aiGuard.js';
import {
  EDUHIVE_SYSTEM_PROMPT, MAX_HISTORY_MESSAGES, buildHistory, isAiAvailable, getAiStatus, callGemini,
  summarizeText, summarizePdfBuffer, generateQuestions
} from '../services/aiService.js';

const router = express.Router();

/** Charge one request, run it, and refund it if it failed or came from the cache. */
const withQuota = async (userId, fn) => {
  await reserveQuota(userId);
  try {
    const result = await fn();
    if (result?.cached) await refundQuota(userId, { cacheHit: true });
    return result;
  } catch (err) {
    await refundQuota(userId);
    throw err;
  }
};

const requireAi = (req, res, next) =>
  (isAiAvailable() ? next() : res.status(503).json({ error: getAiStatus().message, ai_available: false }));

router.get('/status', verifyToken, asyncHandler(async (req, res) =>
  res.status(200).json({ ...getAiStatus(), usage_today: await getUsageToday(req.user.user_id) })));

router.get('/chat/sessions', verifyToken, asyncHandler(async (req, res) => {
  const sessions = await ChatMessage.aggregate([
    { $match: { user_id: req.user.user_id } },
    { $sort: { created_at: 1 } },
    { $group: { _id: '$session_id', first_message: { $first: '$content' }, last_activity: { $last: '$created_at' }, message_count: { $sum: 1 } } },
    { $sort: { last_activity: -1 } },
    { $limit: 30 }
  ]);
  return res.status(200).json(sessions.map((s) => ({
    session_id: s._id, title: (s.first_message || 'Conversation').slice(0, 60), last_activity: s.last_activity, message_count: s.message_count
  })));
}));

router.post('/chat', verifyToken, requireAi, aiGenerationLimiter, validate({ body: aiChatBodySchema }), asyncHandler(async (req, res) => {
  const { message, subject } = req.body;
  const { user_id, role } = req.user;
  const sessionId = req.body.session_id || `chat_${user_id}_${Date.now()}`;

  const response = await withQuota(user_id, async () => {
    // Newest first, then trimmed: the model must see the END of a long chat.
    const recent = await ChatMessage.find({ session_id: sessionId, user_id }, { _id: 0, role: 1, content: 1 })
      .sort({ created_at: -1 }).limit(MAX_HISTORY_MESSAGES).lean();
    const context = `${subject && subject !== 'General' ? `\nActive Subject Focus: ${subject}` : ''}\nUser Role: ${role}`;
    return callGemini({ prompt: message, history: buildHistory(recent), system: EDUHIVE_SYSTEM_PROMPT + context, userId: user_id });
  });

  // Question and answer are stored together, only on success, so a failed call
  // never leaves an unanswered turn to confuse later requests.
  const askedAt = new Date();
  await ChatMessage.insertMany([
    { session_id: sessionId, user_id, role: 'user', content: message, created_at: askedAt },
    { session_id: sessionId, user_id, role: 'assistant', content: response, created_at: new Date(askedAt.getTime() + 1) }
  ]);
  return res.status(200).json({ session_id: sessionId, response, ai_available: true });
}));

router.get('/chat/history/:session_id', verifyToken, asyncHandler(async (req, res) => {
  const newest = await ChatMessage.find({ session_id: req.params.session_id, user_id: req.user.user_id }, { _id: 0, __v: 0 })
    .sort({ created_at: -1 }).limit(200).lean();
  return res.status(200).json({ session_id: req.params.session_id, message_count: newest.length, messages: newest.reverse() });
}));

router.delete('/chat/history/:session_id', verifyToken, asyncHandler(async (req, res) => {
  await ChatMessage.deleteMany({ session_id: req.params.session_id, user_id: req.user.user_id });
  return res.status(200).json({ message: 'Conversation cleared' });
}));

router.post('/summarize', verifyToken, requireAi, aiGenerationLimiter, validate({ body: aiSummarizeBodySchema }), asyncHandler(async (req, res) => {
  const { text, mode, max_length } = req.body;
  const userId = req.user.user_id;
  return res.status(200).json(await withQuota(userId, () => summarizeText({ text, mode, maxLength: max_length, userId })));
}));

const pdfUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single('file');

router.post('/summarize-pdf', verifyToken, aiPdfLimiter, (req, res, next) => pdfUpload(req, res, (err) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return next(new AppError('PDF is too large (max 15MB)', 413));
  return next(err);
}), validate({ body: aiPdfFieldsSchema }), asyncHandler(async (req, res) => {
  if (!req.file) throw new AppError('PDF file is required', 400);
  const userId = req.user.user_id;
  try {
    const result = await withQuota(userId, () => summarizePdfBuffer({
      fileBuffer: req.file.buffer, fileName: req.file.originalname.slice(0, 200), mode: req.body.mode, maxLength: req.body.max_length, userId
    }));
    return res.status(200).json(result);
  } catch (err) {
    if (err.payload) return res.status(err.status).json(err.payload);
    throw err;
  }
}));

router.post('/generate-questions', verifyToken, requireAi, aiGenerationLimiter, validate({ body: aiQuizBodySchema }), asyncHandler(async (req, res) => {
  const { topic, num_questions, difficulty } = req.body;
  const userId = req.user.user_id;
  return res.status(200).json(await withQuota(userId, () => generateQuestions({ topic, numQuestions: num_questions, difficulty, userId })));
}));

router.get('/summaries', verifyToken, asyncHandler(async (req, res) =>
  res.status(200).json(await SavedSummary.find({ user_id: req.user.user_id }, { _id: 0, __v: 0 }).sort({ created_at: -1 }).limit(100).lean())));

router.post('/summaries', verifyToken, validate({ body: saveSummaryBodySchema }), asyncHandler(async (req, res) => {
  const saved = await SavedSummary.create({ ...req.body, original_length: req.body.original_length || req.body.summary.length, user_id: req.user.user_id });
  const { _id, __v, ...doc } = saved.toObject();
  return res.status(201).json(doc);
}));

router.delete('/summaries/:summary_id', verifyToken, asyncHandler(async (req, res) => {
  const result = await SavedSummary.deleteOne({ summary_id: req.params.summary_id, user_id: req.user.user_id });
  if (result.deletedCount === 0) throw new AppError('Saved summary not found', 404);
  return res.status(200).json({ message: 'Summary deleted' });
}));

export default router;

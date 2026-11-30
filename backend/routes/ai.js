import express from 'express';
import ChatMessage from '../models/ChatMessage.js';
import SavedSummary from '../models/SavedSummary.js';
import { verifyToken } from '../middleware/auth.js';
import { aiGenerationLimiter, aiPdfLimiter } from '../middleware/rateLimiters.js';
import { AppError } from '../utils/errors.js';
import {
  EDUHIVE_SYSTEM_PROMPT,
  SUMMARY_MODE_PROMPTS,
  isAiAvailable,
  getAiStatus,
  callGemini,
  summarizeChunksWithConcurrency,
  summarizeText,
  summarizePdfBuffer,
  generateQuestions
} from '../services/aiService.js';

export { callGemini, summarizeChunksWithConcurrency };

const router = express.Router();

const isProduction = process.env.NODE_ENV === 'production';
const MAX_CHAT_MESSAGE_LENGTH = 4000;
const MAX_SUMMARIZE_TEXT_LENGTH = 50000;

const safeErrorDetails = (error) => (isProduction ? undefined : error.message);

router.get('/status', verifyToken, (req, res) => {
  return res.status(200).json(getAiStatus());
});

router.get('/chat/sessions', verifyToken, async (req, res, next) => {
  try {
    const sessions = await ChatMessage.aggregate([
      { $match: { user_id: req.user.user_id } },
      { $sort: { created_at: 1 } },
      {
        $group: {
          _id: '$session_id',
          first_message: { $first: '$content' },
          last_activity: { $last: '$created_at' },
          message_count: { $sum: 1 }
        }
      },
      { $sort: { last_activity: -1 } },
      { $limit: 30 }
    ]);

    return res.status(200).json(
      sessions.map((s) => ({
        session_id: s._id,
        title: (s.first_message || 'Conversation').slice(0, 60),
        last_activity: s.last_activity,
        message_count: s.message_count
      }))
    );
  } catch (error) {
    return next(error);
  }
});

router.post('/chat', verifyToken, aiGenerationLimiter, async (req, res) => {
  try {
    const { message, session_id, subject } = req.body;

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Valid message is required' });
    }
    if (message.length > MAX_CHAT_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `Message must be ${MAX_CHAT_MESSAGE_LENGTH} characters or fewer` });
    }

    if (!isAiAvailable()) {
      return res.status(503).json({
        error: 'AI Assistant is unavailable because GEMINI_API_KEY is not configured on the server.',
        ai_available: false
      });
    }

    const chatSessionId = session_id || `chat_${req.user.user_id}_${Date.now()}`;

    await ChatMessage.create({
      session_id: chatSessionId,
      user_id: req.user.user_id,
      role: 'user',
      content: message.trim()
    });

    const conversationHistory = await ChatMessage.find(
      { session_id: chatSessionId, user_id: req.user.user_id },
      { _id: 0 }
    ).sort({ created_at: 1 }).limit(20);

    const messages = conversationHistory.map((msg) => ({
      role: msg.role === 'user' ? 'user' : 'assistant',
      content: msg.content
    }));

    const subjectContext = subject && subject !== 'General'
      ? `\nActive Subject Focus: ${subject}\nUser Role: ${req.user.role}`
      : `\nUser Role: ${req.user.role}`;

    const assistantMessage = await callGemini(messages, `${EDUHIVE_SYSTEM_PROMPT}${subjectContext}`);

    await ChatMessage.create({
      session_id: chatSessionId,
      user_id: req.user.user_id,
      role: 'assistant',
      content: assistantMessage
    });

    return res.status(200).json({
      session_id: chatSessionId,
      response: assistantMessage,
      conversation_length: conversationHistory.length + 2,
      ai_available: true
    });
  } catch (error) {
    console.error('AI Chat error:', error);
    return res.status(error.status || 500).json({
      error: (error.status === 503 || error.status === 504) ? error.message : 'Failed to process chat with Gemini',
      details: safeErrorDetails(error),
      ai_available: isAiAvailable()
    });
  }
});

router.get('/chat/history/:session_id', verifyToken, async (req, res) => {
  try {
    const messages = await ChatMessage.find(
      { session_id: req.params.session_id, user_id: req.user.user_id },
      { _id: 0 }
    ).sort({ created_at: 1 });

    return res.status(200).json({
      session_id: req.params.session_id,
      message_count: messages.length,
      messages
    });
  } catch (error) {
    console.error('Get chat history error:', error);
    return res.status(500).json({ error: 'Failed to fetch chat history' });
  }
});

router.delete('/chat/history/:session_id', verifyToken, async (req, res) => {
  try {
    await ChatMessage.deleteMany({
      session_id: req.params.session_id,
      user_id: req.user.user_id
    });
    return res.status(200).json({ message: 'Conversation cleared' });
  } catch (error) {
    console.error('Clear chat history error:', error);
    return res.status(500).json({ error: 'Failed to clear chat history' });
  }
});

router.post('/summarize', verifyToken, aiGenerationLimiter, async (req, res) => {
  try {
    const { text, max_length, mode } = req.body;

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Text is required' });
    }
    if (text.length > MAX_SUMMARIZE_TEXT_LENGTH) {
      return res.status(400).json({ error: `Text must be ${MAX_SUMMARIZE_TEXT_LENGTH} characters or fewer` });
    }
    if (!isAiAvailable()) {
      return res.status(503).json({
        error: 'Summarization is unavailable because GEMINI_API_KEY is not configured on the server.',
        ai_available: false
      });
    }

    const result = await summarizeText({ text, maxLength: max_length, mode });
    return res.status(200).json(result);
  } catch (error) {
    console.error('AI Summarize error:', error);
    return res.status(error.status || 500).json({
      error: (error.status === 503 || error.status === 504) ? error.message : 'Failed to generate summary',
      details: safeErrorDetails(error),
      ai_available: isAiAvailable()
    });
  }
});

router.post('/summarize-pdf', verifyToken, aiPdfLimiter, async (req, res, next) => {
  const multer = (await import('multer')).default;
  const pdfUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
        cb(null, true);
      } else {
        const err = new Error('Only PDF files are allowed');
        err.status = 400;
        cb(err);
      }
    }
  }).single('file');

  pdfUpload(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        const status = uploadErr.status || (uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
        return res.status(status).json({
          error: uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'PDF is too large (max 15MB)'
            : (uploadErr.message || 'Failed to upload PDF')
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: 'PDF file is required' });
      }

      const fileBuffer = req.file.buffer;
      req.file.buffer = null; // Release uploaded PDF buffer reference promptly.

      const result = await summarizePdfBuffer({
        fileBuffer,
        fileName: req.file.originalname,
        mode: req.body.mode,
        maxLength: req.body.max_length
      });

      return res.status(200).json(result);
    } catch (error) {
      if (req.file) req.file.buffer = null;
      if (error instanceof AppError) {
        return next(error);
      }
      if (error.status === 503 && error.payload) {
        return res.status(503).json(error.payload);
      }
      if (error.isParserUnavailable) {
        return res.status(500).json({ error: error.message });
      }
      console.error('AI Summarize PDF error:', error);
      return res.status(error.status || 500).json({
        error: (error.status === 503 || error.status === 504) ? error.message : 'Failed to summarize PDF',
        details: safeErrorDetails(error)
      });
    }
  });
});

router.get('/summaries', verifyToken, async (req, res, next) => {
  try {
    const summaries = await SavedSummary.find({ user_id: req.user.user_id }, { _id: 0 }).sort({ created_at: -1 });
    return res.status(200).json(summaries);
  } catch (error) {
    return next(error);
  }
});

router.post('/summaries', verifyToken, async (req, res, next) => {
  try {
    const { title, source_name, mode, summary, page_count, original_length } = req.body;
    if (!title || !summary) {
      return res.status(400).json({ error: 'Title and summary content are required' });
    }
    const saved = await SavedSummary.create({
      user_id: req.user.user_id,
      title: title.trim(),
      source_name: source_name || 'Text Input',
      mode: SUMMARY_MODE_PROMPTS[mode] ? mode : 'quick_revision',
      summary,
      page_count: page_count || null,
      original_length: original_length || summary.length
    });
    const { _id, ...doc } = saved.toObject();
    return res.status(201).json(doc);
  } catch (error) {
    return next(error);
  }
});

router.delete('/summaries/:summary_id', verifyToken, async (req, res, next) => {
  try {
    const result = await SavedSummary.deleteOne({
      summary_id: req.params.summary_id,
      user_id: req.user.user_id
    });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Saved summary not found' });
    }
    return res.status(200).json({ message: 'Summary deleted' });
  } catch (error) {
    return next(error);
  }
});

router.post('/generate-questions', verifyToken, aiGenerationLimiter, async (req, res) => {
  try {
    const { topic, num_questions, difficulty } = req.body;
    if (!topic) return res.status(400).json({ error: 'Topic is required' });

    if (!isAiAvailable()) {
      return res.status(503).json({
        error: 'Quiz generation is unavailable because GEMINI_API_KEY is not configured on the server.',
        ai_available: false
      });
    }

    const result = await generateQuestions({
      topic,
      numQuestions: num_questions,
      difficulty
    });
    return res.status(200).json(result);
  } catch (error) {
    if (error.status === 502 && error.message.includes('invalid response')) {
      return res.status(502).json({ error: error.message });
    }
    console.error('AI Generate Questions error:', error);
    return res.status(error.status || 500).json({
      error: (error.status === 503 || error.status === 504) ? error.message : 'Failed to generate questions',
      details: safeErrorDetails(error)
    });
  }
});

export default router;

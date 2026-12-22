import express from 'express';
import Content from '../models/Content.js';
import UserProgress from '../models/UserProgress.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { trackContentBodySchema, trackQuizBodySchema } from '../schemas/validation.js';
import { getEnrolledCourseIds } from '../services/accessService.js';
import {
  evaluateBadges,
  getOrCreateProgress,
  trackContentCompletion,
  trackQuizAttempt
} from '../utils/gamification.js';

const router = express.Router();

// Progress tracking is student-only. Teachers must not participate.
const studentOnly = checkPermission('STUDENT');

// Students may only read their own progress; admins may read any student's.
router.get('/user/:user_id', verifyToken, async (req, res, next) => {
  try {
    if (req.user.role === 'TEACHER') {
      return res.status(403).json({
        error: 'Access denied',
        message: 'Progress tracking is available to students only'
      });
    }

    if (req.user.role !== 'STUDENT' && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (req.params.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    // Read first; the upsert (a write) is only needed the very first time.
    const existing = await UserProgress.findOne({ user_id: req.params.user_id }, { _id: 0, __v: 0 }).lean();
    return res.status(200).json(existing || await getOrCreateProgress(req.params.user_id));
  } catch (error) {
    return next(error);
  }
});

// Track content completion - awards points once per unique content item.
router.post('/track/content', verifyToken, studentOnly, validate({ body: trackContentBodySchema }), async (req, res, next) => {
  try {
    const { content_id, time_spent } = req.body;

    // Points are only paid for a real, approved lesson in a course the student takes.
    const content = await Content.findOne({ content_id, status: 'APPROVED' }, { _id: 0, course_id: 1 }).lean();
    if (!content) return res.status(404).json({ error: 'Lesson not found' });
    if (!(await getEnrolledCourseIds(req.user.user_id)).has(content.course_id)) {
      return res.status(403).json({ error: 'Enroll in this course first' });
    }

    const { progress, newlyAwardedBadges } = await trackContentCompletion(req.user.user_id, content_id, time_spent);

    return res.status(200).json({ ...progress, newly_awarded_badges: newlyAwardedBadges.map(b => b.id) });
  } catch (error) {
    return next(error);
  }
});

// Record a quiz attempt. The score is computed in the browser, so it counts for
// history and badges but earns no points: a client must never set its own reward.
router.post('/track/quiz', verifyToken, studentOnly, validate({ body: trackQuizBodySchema }), async (req, res, next) => {
  try {
    const { quiz_id, score, total_questions } = req.body;
    const { progress, newlyAwardedBadges } = await trackQuizAttempt(req.user.user_id, quiz_id, score, total_questions, { award: false });

    return res.status(200).json({ ...progress, newly_awarded_badges: newlyAwardedBadges.map(b => b.id) });
  } catch (error) {
    return next(error);
  }
});

// Re-evaluates the badge catalog against the caller's own current progress.
// Badge ids are never accepted from the client - eligibility is always
// computed server-side from real progress data (see utils/gamification.js).
router.post('/badge', verifyToken, studentOnly, async (req, res, next) => {
  try {
    const progress = await getOrCreateProgress(req.user.user_id);

    const newBadges = evaluateBadges(progress);
    progress.updated_at = new Date();
    await progress.save();

    return res.status(200).json({ ...progress.toObject(), newly_awarded_badges: newBadges.map(b => b.id) });
  } catch (error) {
    return next(error);
  }
});

export default router;

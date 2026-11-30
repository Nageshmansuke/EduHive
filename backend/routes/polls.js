import express from 'express';
import Poll from '../models/Poll.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { paginationQuerySchema, createPollBodySchema } from '../schemas/validation.js';
import { awardPoints, POINTS } from '../utils/gamification.js';
import { parsePagination, applyPaginationHeaders, slicePaginatedDocs } from '../utils/pagination.js';
import { canAccessPoll } from '../services/accessService.js';

const router = express.Router();

const isExpired = (poll) => poll.expires_at && new Date(poll.expires_at) < new Date();

router.get('/', verifyToken, validate({ query: paginationQuerySchema }), async (req, res, next) => {
  try {
    const { course_id, is_active, poll_type } = req.query;
    const query = {};

    if (course_id) query.course_id = course_id;
    if (is_active !== undefined) query.is_active = is_active === 'true';

    // Teachers must NEVER see student-only polls.
    if (req.user.role === 'TEACHER') {
      query.poll_type = 'TEACHER';
    } else if (poll_type && ['TEACHER', 'STUDENT'].includes(poll_type)) {
      query.poll_type = poll_type;
    }

    const { page, limit, skip } = parsePagination(req.query);
    const docs = await Poll.find(query, { _id: 0 })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit + 1);
    const { items: polls, hasMore } = slicePaginatedDocs(docs, limit);
    applyPaginationHeaders(res, { page, limit, hasMore });
    return res.status(200).json(polls);
  } catch (error) {
    return next(error);
  }
});

router.get('/:poll_id', verifyToken, async (req, res, next) => {
  try {
    const poll = await Poll.findOne({ poll_id: req.params.poll_id }, { _id: 0 });
    if (!poll) {
      return res.status(404).json({ error: 'Poll not found' });
    }

    if (req.user.role === 'TEACHER' && poll.poll_type !== 'TEACHER') {
      return res.status(403).json({ error: 'Teachers cannot access student-only polls' });
    }

    if (!(await canAccessPoll(poll, req.user))) {
      return res.status(403).json({ error: 'Not authorized to access this poll' });
    }

    return res.status(200).json(poll);
  } catch (error) {
    return next(error);
  }
});

router.post('/', verifyToken, checkPermission('STUDENT', 'TEACHER', 'ADMIN'), validate({ body: createPollBodySchema }), async (req, res, next) => {
  try {
    const { question, options, course_id, duration_minutes } = req.body;

    if (!question || !question.trim() || !Array.isArray(options) || options.filter((o) => String(o).trim()).length < 2) {
      return res.status(400).json({ error: 'Question and at least 2 options are required' });
    }

    const pollType = req.user.role === 'STUDENT' ? 'STUDENT' : 'TEACHER';
    const cleanOptions = options.map((o) => String(o).trim()).filter(Boolean);
    const formattedOptions = cleanOptions.map((opt, index) => ({
      option_id: `opt_${Date.now()}_${index}`,
      text: opt,
      votes: 0
    }));

    const parsedDuration = duration_minutes ? parseInt(duration_minutes, 10) : null;
    const expiresAt = parsedDuration && parsedDuration > 0
      ? new Date(Date.now() + parsedDuration * 60 * 1000)
      : null;

    const poll = new Poll({
      question: question.trim(),
      options: formattedOptions,
      created_by: req.user.user_id,
      created_by_name: req.user.name,
      created_by_role: req.user.role,
      poll_type: pollType,
      course_id: course_id || null,
      duration_minutes: parsedDuration,
      expires_at: expiresAt,
      is_active: true,
      voters: []
    });

    await poll.save();

    const { _id, ...savedPoll } = poll.toObject();
    return res.status(201).json(savedPoll);
  } catch (error) {
    return next(error);
  }
});

router.post('/:poll_id/vote', verifyToken, checkPermission('STUDENT'), async (req, res, next) => {
  try {
    const { option_id } = req.body;
    if (!option_id) {
      return res.status(400).json({ error: 'option_id is required' });
    }

    const existingPoll = await Poll.findOne({ poll_id: req.params.poll_id });
    if (!existingPoll) return res.status(404).json({ error: 'Poll not found' });

    if (!(await canAccessPoll(existingPoll, req.user))) {
      return res.status(403).json({ error: 'Not authorized to vote in this poll' });
    }

    if (!existingPoll.is_active || isExpired(existingPoll)) {
      if (existingPoll.is_active && isExpired(existingPoll)) {
        existingPoll.is_active = false;
        existingPoll.closed_at = new Date();
        await existingPoll.save();
      }
      return res.status(400).json({ error: 'Poll is closed' });
    }

    const updatedPoll = await Poll.findOneAndUpdate(
      {
        poll_id: req.params.poll_id,
        is_active: true,
        'voters.user_id': { $ne: req.user.user_id },
        'options.option_id': option_id
      },
      {
        $inc: { 'options.$[opt].votes': 1 },
        $push: { voters: { user_id: req.user.user_id, option_id, voted_at: new Date() } }
      },
      {
        arrayFilters: [{ 'opt.option_id': option_id }],
        new: true,
        projection: { _id: 0 }
      }
    );

    if (!updatedPoll) {
      if (existingPoll.voters.some((v) => v.user_id === req.user.user_id)) {
        return res.status(400).json({ error: 'You have already voted' });
      }
      return res.status(400).json({ error: 'Invalid option' });
    }

    req.io.to(`poll_${updatedPoll.poll_id}`).emit('poll_updated', updatedPoll);
    await awardPoints(req.user.user_id, POINTS.POLL_VOTE, 'Voted in a poll');

    return res.status(200).json(updatedPoll);
  } catch (error) {
    return next(error);
  }
});

router.patch('/:poll_id/close', verifyToken, checkPermission('STUDENT', 'TEACHER', 'ADMIN'), async (req, res, next) => {
  try {
    const poll = await Poll.findOne({ poll_id: req.params.poll_id });
    if (!poll) return res.status(404).json({ error: 'Poll not found' });

    if (poll.created_by !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized to close this poll' });
    }

    poll.is_active = false;
    poll.closed_at = new Date();
    await poll.save();

    const { _id, ...updatedPoll } = poll.toObject();
    req.io.to(`poll_${poll.poll_id}`).emit('poll_closed', updatedPoll);

    return res.status(200).json(updatedPoll);
  } catch (error) {
    return next(error);
  }
});

export default router;

import express from 'express';
import crypto from 'crypto';
import Poll from '../models/Poll.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { pollListQuerySchema, createPollBodySchema } from '../schemas/validation.js';
import { awardPoints, POINTS } from '../utils/gamification.js';
import { parsePagination, applyPaginationHeaders, slicePaginatedDocs } from '../utils/pagination.js';
import { canAccessPoll, canAccessCourseScope, courseScopeFilter } from '../services/accessService.js';
import { AppError, asyncHandler } from '../utils/errors.js';

const router = express.Router();

const isExpired = (poll) => Boolean(poll.expires_at && new Date(poll.expires_at) < new Date());

/**
 * What clients may see. The voter list never leaves the server: it says who
 * voted for what, and it grows with every vote. Pass `userId` to include only
 * that user's own choice; broadcasts omit it because many people receive them.
 */
const toPublic = ({ _id, __v, voters, ...poll }, userId) => ({
  ...poll,
  is_active: poll.is_active && !isExpired(poll),
  ...(userId ? { my_vote: voters?.find((v) => v.user_id === userId)?.option_id || null } : {})
});

// Fetch only the caller's own entry from the voters array.
const withMyVote = (userId) => ({
  _id: 0, poll_id: 1, question: 1, options: 1, created_by: 1, created_by_name: 1, created_by_role: 1, poll_type: 1, course_id: 1,
  duration_minutes: 1, expires_at: 1, is_active: 1, created_at: 1, closed_at: 1, voters: { $elemMatch: { user_id: userId } }
});

router.get('/', verifyToken, validate({ query: pollListQuerySchema }), asyncHandler(async (req, res) => {
  const { course_id, is_active, poll_type } = req.query;
  const { user_id, role } = req.user;
  const and = [await courseScopeFilter(req.user, 'created_by')];
  if (course_id) and.push({ course_id });
  // Teachers must NEVER see student-only polls.
  if (role === 'TEACHER') and.push({ poll_type: 'TEACHER' });
  else if (poll_type) and.push({ poll_type });
  // A poll past its deadline counts as closed even if nothing has touched it since.
  const open = { is_active: true, $or: [{ expires_at: null }, { expires_at: { $gt: new Date() } }] };
  if (is_active === 'true') and.push(open);
  if (is_active === 'false') and.push({ $nor: [open] });

  const { page, limit, skip } = parsePagination(req.query);
  const docs = await Poll.find({ $and: and }, withMyVote(user_id)).sort({ created_at: -1 }).skip(skip).limit(limit + 1).lean();
  const { items, hasMore } = slicePaginatedDocs(docs, limit);
  applyPaginationHeaders(res, { page, limit, hasMore });
  return res.status(200).json(items.map((p) => toPublic(p, user_id)));
}));

router.get('/:poll_id', verifyToken, asyncHandler(async (req, res) => {
  const poll = await Poll.findOne({ poll_id: req.params.poll_id }, withMyVote(req.user.user_id)).lean();
  if (!poll) throw new AppError('Poll not found', 404);
  if (!(await canAccessPoll(poll, req.user))) throw new AppError('Not authorized to access this poll', 403);
  return res.status(200).json(toPublic(poll, req.user.user_id));
}));

router.post('/', verifyToken, validate({ body: createPollBodySchema }), asyncHandler(async (req, res) => {
  const { question, options, course_id, duration_minutes } = req.body;
  if (course_id && !(await canAccessCourseScope(course_id, null, req.user))) {
    throw new AppError('Not authorized to create a poll for this course', 403);
  }
  const poll = await Poll.create({
    question,
    options: options.map((text) => ({ option_id: `opt_${crypto.randomUUID().slice(0, 8)}`, text, votes: 0 })),
    created_by: req.user.user_id,
    created_by_name: req.user.name,
    created_by_role: req.user.role,
    poll_type: req.user.role === 'STUDENT' ? 'STUDENT' : 'TEACHER',
    course_id: course_id || null,
    duration_minutes: duration_minutes || null,
    expires_at: duration_minutes ? new Date(Date.now() + duration_minutes * 60 * 1000) : null
  });
  return res.status(201).json(toPublic(poll.toObject(), req.user.user_id));
}));

router.post('/:poll_id/vote', verifyToken, checkPermission('STUDENT'), asyncHandler(async (req, res) => {
  const { option_id } = req.body;
  const { poll_id } = req.params;
  const { user_id } = req.user;
  if (typeof option_id !== 'string' || !option_id) throw new AppError('option_id is required', 400);

  const poll = await Poll.findOne({ poll_id }, withMyVote(user_id)).lean();
  if (!poll) throw new AppError('Poll not found', 404);
  if (!(await canAccessPoll(poll, req.user))) throw new AppError('Not authorized to vote in this poll', 403);
  if (!poll.is_active || isExpired(poll)) throw new AppError('Poll is closed', 400);
  if (poll.voters?.length) throw new AppError('You have already voted', 400);
  if (!poll.options.some((o) => o.option_id === option_id)) throw new AppError('Invalid option', 400);

  // The checks above give friendly errors. This filter is what guarantees one vote
  // per student: count and voter record change together in one atomic update.
  const updated = await Poll.findOneAndUpdate(
    { poll_id, is_active: true, 'voters.user_id': { $ne: user_id } },
    {
      $inc: { 'options.$[opt].votes': 1 },
      $push: { voters: { user_id, option_id, voted_at: new Date() } }
    },
    { arrayFilters: [{ 'opt.option_id': option_id }], returnDocument: 'after', projection: withMyVote(user_id) }
  ).lean();
  if (!updated) throw new AppError('You have already voted, or the poll has just closed', 409);

  req.io.to(`poll_${poll_id}`).emit('poll_updated', toPublic(updated));
  await awardPoints(user_id, POINTS.POLL_VOTE, 'Voted in a poll');
  return res.status(200).json(toPublic(updated, user_id));
}));

router.patch('/:poll_id/close', verifyToken, asyncHandler(async (req, res) => {
  const { poll_id } = req.params;
  const poll = await Poll.findOne({ poll_id }, { _id: 0, created_by: 1 }).lean();
  if (!poll) throw new AppError('Poll not found', 404);
  if (poll.created_by !== req.user.user_id && req.user.role !== 'ADMIN') throw new AppError('Not authorized to close this poll', 403);

  const closed = await Poll.findOneAndUpdate(
    { poll_id }, { $set: { is_active: false, closed_at: new Date() } },
    { returnDocument: 'after', projection: withMyVote(req.user.user_id) }
  ).lean();
  req.io.to(`poll_${poll_id}`).emit('poll_closed', toPublic(closed));
  return res.status(200).json(toPublic(closed, req.user.user_id));
}));

export default router;

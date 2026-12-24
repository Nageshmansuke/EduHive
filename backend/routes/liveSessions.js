import express from 'express';
import LiveSession from '../models/LiveSession.js';
import { verifyToken } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { createLiveSessionBodySchema, liveSessionQuerySchema } from '../schemas/validation.js';
import { buildIceServersConfig } from '../config/iceServers.js';
import StudyGroup from '../models/StudyGroup.js';
import { assertCanCreateIn, courseScopeFilter } from '../services/accessService.js';
import { notifyGroup } from '../services/groupService.js';
import { endLiveSession } from '../sockets/videoChat.js';
import { AppError, asyncHandler } from '../utils/errors.js';

const router = express.Router();

router.get('/ice-servers', verifyToken, (req, res) => {
  res.set('Cache-Control', 'no-store'); // may contain short-lived TURN credentials
  return res.status(200).json(buildIceServersConfig(process.env, { userId: req.user.user_id }));
});

router.get('/', verifyToken, validate({ query: liveSessionQuerySchema }), asyncHandler(async (req, res) => {
  const { room_type, status } = req.query;
  const query = await courseScopeFilter(req.user, 'host_id');
  if (room_type) query.room_type = room_type;
  query.status = status || { $in: ['SCHEDULED', 'ACTIVE'] };

  // Attendance (who was present) is not part of the public lobby.
  const sessions = await LiveSession.find(query, { _id: 0, __v: 0, attendees: 0 })
    .sort({ created_at: -1 }).limit(50).lean();
  return res.status(200).json(sessions);
}));

router.post('/', verifyToken, validate({ body: createLiveSessionBodySchema }), asyncHandler(async (req, res) => {
  const { title, description, course_id, group_id, scheduled_for, room_type } = req.body;
  await assertCanCreateIn({ course_id, group_id }, req.user);
  const group = group_id ? await StudyGroup.findOne({ group_id }, { _id: 0, name: 1 }).lean() : null;

  // Only teachers/admins can create official CLASSROOM sessions; students create STUDY_ROOMs.
  const isStaff = req.user.role === 'TEACHER' || req.user.role === 'ADMIN';
  const session = await LiveSession.create({
    title,
    description: description || '',
    room_type: isStaff && !group && room_type !== 'STUDY_ROOM' ? 'CLASSROOM' : 'STUDY_ROOM',
    course_id: course_id || null,
    group_id: group_id || null,
    group_name: group?.name,
    host_id: req.user.user_id,
    host_name: req.user.name,
    host_role: req.user.role,
    status: scheduled_for ? 'SCHEDULED' : 'ACTIVE',
    scheduled_for: scheduled_for ? new Date(scheduled_for) : null,
    attendees: [{ user_id: req.user.user_id, name: req.user.name, role: req.user.role, joined_at: new Date() }]
  });

  if (group) notifyGroup(req.io, group_id, 'planned');
  const { _id, __v, attendees, ...saved } = session.toObject();
  return res.status(201).json(saved);
}));

router.patch('/:session_id/end', verifyToken, asyncHandler(async (req, res) => {
  const session = await LiveSession.findOne({ session_id: req.params.session_id }, { host_id: 1, group_id: 1 }).lean();
  if (!session) throw new AppError('Session not found', 404);
  if (session.host_id !== req.user.user_id && req.user.role !== 'ADMIN') {
    throw new AppError('Only the host or admin can end this session', 403);
  }
  // Same path as the socket event, so people in the room are told immediately.
  await endLiveSession(req.io, req.params.session_id, req.user);
  if (session.group_id) notifyGroup(req.io, session.group_id, 'planned');
  return res.status(200).json({ message: 'Session ended', session_id: req.params.session_id });
}));

export default router;

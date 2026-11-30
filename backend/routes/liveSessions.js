import express from 'express';
import LiveSession from '../models/LiveSession.js';
import { verifyToken } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { createLiveSessionBodySchema } from '../schemas/validation.js';
import { buildIceServersConfig } from '../config/iceServers.js';

const router = express.Router();

router.get('/ice-servers', verifyToken, (req, res) => {
  const config = buildIceServersConfig(process.env, { userId: req.user?.user_id });
  return res.status(200).json(config);
});

router.get('/', verifyToken, async (req, res, next) => {
  try {
    const { room_type, status } = req.query;
    const query = {};
    if (room_type && ['CLASSROOM', 'STUDY_ROOM'].includes(room_type)) {
      query.room_type = room_type;
    }
    if (status && ['SCHEDULED', 'ACTIVE', 'ENDED'].includes(status)) {
      query.status = status;
    } else {
      query.status = { $in: ['SCHEDULED', 'ACTIVE'] };
    }

    const sessions = await LiveSession.find(query, { _id: 0 }).sort({ created_at: -1 }).limit(50);
    return res.status(200).json(sessions);
  } catch (error) {
    return next(error);
  }
});

router.post('/', verifyToken, validate({ body: createLiveSessionBodySchema }), async (req, res, next) => {
  try {
    const { title, description, course_id, scheduled_for, room_type } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Session title is required' });
    }

    // Only teachers/admins can create official CLASSROOM sessions; students create STUDY_ROOMs.
    const resolvedType = (req.user.role === 'TEACHER' || req.user.role === 'ADMIN') && room_type !== 'STUDY_ROOM'
      ? 'CLASSROOM'
      : 'STUDY_ROOM';

    const session = await LiveSession.create({
      title: title.trim(),
      description: description || '',
      room_type: resolvedType,
      course_id: course_id || null,
      host_id: req.user.user_id,
      host_name: req.user.name,
      host_role: req.user.role,
      status: scheduled_for ? 'SCHEDULED' : 'ACTIVE',
      scheduled_for: scheduled_for ? new Date(scheduled_for) : null,
      attendees: [{
        user_id: req.user.user_id,
        name: req.user.name,
        role: req.user.role,
        joined_at: new Date()
      }]
    });

    const { _id, ...saved } = session.toObject();
    return res.status(201).json(saved);
  } catch (error) {
    return next(error);
  }
});

router.patch('/:session_id/end', verifyToken, async (req, res, next) => {
  try {
    const session = await LiveSession.findOne({ session_id: req.params.session_id });
    if (!session) return res.status(404).json({ error: 'Session not found' });

    if (session.host_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Only the host or admin can end this session' });
    }

    session.status = 'ENDED';
    session.ended_at = new Date();
    await session.save();

    return res.status(200).json({ message: 'Session ended', session_id: session.session_id });
  } catch (error) {
    return next(error);
  }
});

export default router;


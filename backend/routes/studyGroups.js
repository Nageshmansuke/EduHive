import express from 'express';
import LiveSession from '../models/LiveSession.js';
import StudyGroup, { MAX_GROUP_MEMBERS, newInviteCode } from '../models/StudyGroup.js';
import StudyNote from '../models/StudyNote.js';
import User from '../models/User.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { groupJoinLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validate.js';
import { createGroupBodySchema, joinGroupBodySchema } from '../schemas/validation.js';
import { groupsTag } from '../services/accessService.js';
import { deleteGroup, joinGroup, notifyGroup, openGroupCall, removeMember } from '../services/groupService.js';
import { getRoomStore } from '../services/roomStore.js';
import { invalidateTags } from '../utils/cache.js';
import { AppError, asyncHandler } from '../utils/errors.js';

const router = express.Router();
const MAX_GROUPS_PER_STUDENT = 20;
const HIDE = { _id: 0, __v: 0 };

router.use(verifyToken);

/** Groups are private: to anyone who is not a member, they do not exist. */
const loadMine = async (req) => {
  const group = await StudyGroup.findOne({ group_id: req.params.group_id, 'members.user_id': req.user.user_id }, HIDE).lean();
  if (!group) throw new AppError('Study group not found', 404);
  return group;
};
const loadOwned = async (req) => {
  const group = await loadMine(req);
  if (group.creator_id !== req.user.user_id) throw new AppError('Only the group owner can do this', 403);
  return group;
};
const inCall = async (sessionId) => new Set((await getRoomStore().listParticipants(sessionId)).map((p) => p.user_id)).size;
const assertRoomForMore = async (userId) => {
  if (await StudyGroup.countDocuments({ 'members.user_id': userId }) >= MAX_GROUPS_PER_STUDENT) {
    throw new AppError(`You can be in up to ${MAX_GROUPS_PER_STUDENT} study groups`, 400);
  }
};

router.get('/', asyncHandler(async (req, res) => {
  const groups = await StudyGroup.find({ 'members.user_id': req.user.user_id }, HIDE).sort({ updated_at: -1 }).lean();
  const calls = await LiveSession.find(
    { group_id: { $in: groups.map((g) => g.group_id) }, group_call: true, status: 'ACTIVE' }, { _id: 0, session_id: 1, group_id: 1 }
  ).lean();
  const people = new Map(await Promise.all(calls.map(async (c) => [c.group_id, await inCall(c.session_id)])));
  res.status(200).json(groups.map((g) => ({ ...g, max_members: MAX_GROUP_MEMBERS, in_call: people.get(g.group_id) || 0 })));
}));

router.post('/', checkPermission('STUDENT'), validate({ body: createGroupBodySchema }), asyncHandler(async (req, res) => {
  await assertRoomForMore(req.user.user_id);
  const group = await StudyGroup.create({
    ...req.body, creator_id: req.user.user_id, creator_name: req.user.name,
    members: [{ user_id: req.user.user_id, user_name: req.user.name }]
  });
  invalidateTags(groupsTag(req.user.user_id));
  const { _id, __v, ...saved } = group.toObject();
  res.status(201).json({ ...saved, max_members: MAX_GROUP_MEMBERS });
}));

// Limited, so invite codes cannot be guessed by trying many.
router.post('/join', checkPermission('STUDENT'), groupJoinLimiter, validate({ body: joinGroupBodySchema }), asyncHandler(async (req, res) => {
  await assertRoomForMore(req.user.user_id);
  const { group, error, status } = await joinGroup(req.io, req.body.invite_code, req.user);
  if (error) throw new AppError(error, status);
  res.status(200).json({ ...group, max_members: MAX_GROUP_MEMBERS });
}));

/** Everything the group page shows, in one request. */
router.get('/:group_id', asyncHandler(async (req, res) => {
  const group = await loadMine(req);
  const { group_id } = group;
  const [users, sessions, whiteboards, notes] = await Promise.all([
    User.find({ user_id: { $in: group.members.map((m) => m.user_id) } }, { _id: 0, user_id: 1, name: 1, picture: 1 }).lean(),
    LiveSession.find({
      group_id,
      $or: [{ status: 'ACTIVE' }, { status: 'SCHEDULED', scheduled_for: { $gte: new Date(Date.now() - 6 * 3_600_000) } }]
    }, { ...HIDE, attendees: 0 }).sort({ scheduled_for: 1 }).lean(),
    WhiteboardSession.find({ group_id, is_active: true }, { _id: 0, session_id: 1, name: 1, creator_name: 1, created_by: 1, created_at: 1 }).sort({ created_at: -1 }).limit(20).lean(),
    StudyNote.find({ group_id }, { _id: 0, note_id: 1, title: 1, user_name: 1, updated_at: 1 }).sort({ updated_at: -1 }).limit(5).lean()
  ]);
  const byId = new Map(users.map((u) => [u.user_id, u]));
  const withPeople = await Promise.all(sessions.map(async (s) => ({ ...s, in_call: await inCall(s.session_id) })));
  res.status(200).json({
    ...group,
    max_members: MAX_GROUP_MEMBERS,
    members: group.members.map((m) => ({ ...m, user_name: byId.get(m.user_id)?.name || m.user_name, picture: byId.get(m.user_id)?.picture })),
    call: withPeople.find((s) => s.group_call) || null,
    planned: withPeople.filter((s) => !s.group_call && s.scheduled_for),
    whiteboards,
    notes
  });
}));

router.post('/:group_id/call', asyncHandler(async (req, res) => {
  res.status(200).json(await openGroupCall(req.io, await loadMine(req), req.user));
}));

router.post('/:group_id/invite-code', asyncHandler(async (req, res) => {
  const { group_id } = await loadOwned(req);
  const invite_code = newInviteCode();
  await StudyGroup.updateOne({ group_id }, { $set: { invite_code } });
  notifyGroup(req.io, group_id, 'invite');
  res.status(200).json({ invite_code });
}));

router.post('/:group_id/leave', asyncHandler(async (req, res) => {
  const { group_id } = await loadMine(req);
  await removeMember(req.io, group_id, req.user.user_id);
  res.status(200).json({ message: 'You left the group' });
}));

router.delete('/:group_id/members/:user_id', asyncHandler(async (req, res) => {
  const group = await loadOwned(req);
  if (req.params.user_id === group.creator_id) throw new AppError('Leave the group instead of removing yourself', 400);
  if (!(await removeMember(req.io, group.group_id, req.params.user_id))) throw new AppError('That person is not in this group', 404);
  // The old code would let them straight back in.
  await StudyGroup.updateOne({ group_id: group.group_id }, { $set: { invite_code: newInviteCode() } });
  res.status(200).json({ message: 'Member removed' });
}));

router.delete('/:group_id', asyncHandler(async (req, res) => {
  await deleteGroup(req.io, await loadOwned(req));
  res.status(200).json({ message: 'Study group deleted' });
}));

export default router;

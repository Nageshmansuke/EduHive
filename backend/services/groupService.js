import LiveSession from '../models/LiveSession.js';
import SessionChat from '../models/SessionChat.js';
import StudyGroup, { MAX_GROUP_MEMBERS } from '../models/StudyGroup.js';
import StudyNote from '../models/StudyNote.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import { invalidateTags } from '../utils/cache.js';
import { groupsTag } from './accessService.js';
import { roomTag } from './chatService.js';
import { getRoomStore } from './roomStore.js';
import { clearWhiteboardState, updateWhiteboardPermission } from './whiteboardState.js';
import { endLiveSession, removeUserFromRoom } from '../sockets/videoChat.js';

/** Tell people on the group's page to refresh. */
export const notifyGroup = (io, groupId, change) => io?.to(`chat_${groupId}`).emit('group_updated', { group_id: groupId, change });

const changed = (io, groupId, change, ...userIds) => {
  invalidateTags(roomTag(groupId), ...userIds.map(groupsTag));
  notifyGroup(io, groupId, change);
};

/** Atomic: the filter holds both rules, so ten simultaneous joins cannot overfill a group or add someone twice. */
export const joinGroup = async (io, inviteCode, user) => {
  const group = await StudyGroup.findOneAndUpdate(
    { invite_code: inviteCode, 'members.user_id': { $ne: user.user_id }, [`members.${MAX_GROUP_MEMBERS - 1}`]: { $exists: false } },
    { $push: { members: { user_id: user.user_id, user_name: user.name, joined_at: new Date() } }, $set: { updated_at: new Date() } },
    { returnDocument: 'after', projection: { _id: 0, __v: 0 } }
  ).lean();
  if (group) {
    changed(io, group.group_id, 'members', user.user_id);
    return { group };
  }
  const existing = await StudyGroup.findOne({ invite_code: inviteCode }, { _id: 0, __v: 0 }).lean();
  if (!existing) return { error: 'That invite code is not valid. Ask your friend for a new one.', status: 404 };
  if (existing.members.some((m) => m.user_id === user.user_id)) return { group: existing };
  return { error: `This group is full (${MAX_GROUP_MEMBERS} members).`, status: 409 };
};

/** Cut one person off from everything in the group at once: chat, calls and whiteboards. */
const evict = async (io, groupId, userId) => {
  const [sessions, boards] = await Promise.all([
    LiveSession.find({ group_id: groupId, status: { $ne: 'ENDED' } }, { _id: 0, session_id: 1 }).lean(),
    WhiteboardSession.find({ group_id: groupId }, { _id: 0, session_id: 1 }).lean()
  ]);
  await WhiteboardSession.updateMany({ group_id: groupId }, { $pull: { participants: { user_id: userId } } });
  if (!io) return;
  for (const s of sessions) await removeUserFromRoom(io, s.session_id, userId);
  boards.forEach((b) => updateWhiteboardPermission(b.session_id, userId, false));
  io.in(`user:${userId}`).socketsLeave([
    `chat_${groupId}`,
    ...sessions.map((s) => `chat_${s.session_id}`),
    ...boards.flatMap((b) => [`chat_${b.session_id}`, `wb_${b.session_id}`])
  ]);
};

export const deleteGroup = async (io, group) => {
  const { group_id } = group;
  const [sessions, boards] = await Promise.all([
    LiveSession.find({ group_id, status: { $ne: 'ENDED' } }, { _id: 0, session_id: 1 }).lean(),
    WhiteboardSession.find({ group_id }, { _id: 0, session_id: 1 }).lean()
  ]);
  await StudyGroup.deleteOne({ group_id });
  changed(io, group_id, 'deleted', ...group.members.map((m) => m.user_id));
  if (io) for (const s of sessions) await endLiveSession(io, s.session_id, { user_id: group.creator_id, name: group.creator_name });
  await LiveSession.updateMany({ group_id }, { $set: { status: 'ENDED', ended_at: new Date() } });
  boards.forEach((b) => {
    clearWhiteboardState(b.session_id);
    invalidateTags(roomTag(b.session_id));
    io?.to(`wb_${b.session_id}`).emit('whiteboard_closed');
  });
  await WhiteboardSession.deleteMany({ group_id });
  await SessionChat.deleteMany({ session_id: { $in: [group_id, ...sessions.map((s) => s.session_id), ...boards.map((b) => b.session_id)] } });
  // Notes belong to the person who wrote them, so they go back to being private.
  await StudyNote.updateMany({ group_id }, { $set: { group_id: null } });
  io?.in(`chat_${group_id}`).socketsLeave(`chat_${group_id}`);
};

/** Someone leaves or is removed. The longest-standing member takes over from an owner; an empty group is deleted. */
export const removeMember = async (io, groupId, userId) => {
  const group = await StudyGroup.findOneAndUpdate(
    { group_id: groupId, 'members.user_id': userId },
    { $pull: { members: { user_id: userId } }, $set: { updated_at: new Date() } },
    { returnDocument: 'after' }
  ).lean();
  if (!group) return false;
  invalidateTags(groupsTag(userId), roomTag(groupId));
  await evict(io, groupId, userId);
  if (!group.members.length) await deleteGroup(io, group);
  else if (group.creator_id === userId) {
    const next = group.members[0];
    await StudyGroup.updateOne({ group_id: groupId, creator_id: userId }, { $set: { creator_id: next.user_id, creator_name: next.user_name } });
  }
  changed(io, groupId, 'members');
  return true;
};

export const leaveAllGroups = async (io, userId) => {
  const groups = await StudyGroup.find({ 'members.user_id': userId }, { _id: 0, group_id: 1 }).lean();
  for (const g of groups) await removeMember(io, g.group_id, userId);
};

/**
 * The group's one open call. If two people press "Start" at once, the unique index
 * on LiveSession lets one create it and the other joins the same call.
 */
export const openGroupCall = async (io, group, user) => {
  const filter = { group_id: group.group_id, group_call: true, status: 'ACTIVE' };
  let session = await LiveSession.findOne(filter, { _id: 0, __v: 0, attendees: 0 }).lean();
  if (!session) {
    try {
      const doc = await LiveSession.create({
        ...filter, group_name: group.name, title: `${group.name}: study call`, room_type: 'STUDY_ROOM',
        host_id: user.user_id, host_name: user.name, host_role: user.role
      });
      const { _id, __v, attendees, ...created } = doc.toObject();
      session = created;
    } catch (err) {
      if (err.code !== 11000) throw err;
      session = await LiveSession.findOne(filter, { _id: 0, __v: 0, attendees: 0 }).lean();
    }
  }
  // Friends elsewhere in the app hear about it, but only when the call is just starting.
  if (session && !(await getRoomStore().listParticipants(session.session_id)).length) {
    group.members.filter((m) => m.user_id !== user.user_id).forEach((m) => io.to(`user:${m.user_id}`).emit('group_call_started', {
      group_id: group.group_id, group_name: group.name, session_id: session.session_id, by: user.name
    }));
    notifyGroup(io, group.group_id, 'call');
  }
  return session;
};

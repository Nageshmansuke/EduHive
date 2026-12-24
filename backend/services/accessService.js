import Course from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import NoteCollaboration from '../models/NoteCollaboration.js';
import StudyGroup from '../models/StudyGroup.js';
import { cached } from '../utils/cache.js';
import { AppError } from '../utils/errors.js';

const TTL_MS = 60_000;

/** Set of course ids a student is enrolled in (cached; invalidated on enroll and course delete). */
export const getEnrolledCourseIds = async (userId) =>
  cached(`enrolled:${userId}`, { ttlMs: TTL_MS, tags: [`enrolled:${userId}`, 'courses'] }, async () => {
    const rows = await Enrollment.find({ user_id: userId }, { _id: 0, course_id: 1 }).lean();
    return new Set(rows.map((r) => r.course_id));
  });

/** Set of course ids a teacher owns. */
export const getOwnedCourseIds = async (userId) =>
  cached(`owned:${userId}`, { ttlMs: TTL_MS, tags: ['courses'] }, async () => {
    const rows = await Course.find({ instructor_id: userId }, { _id: 0, course_id: 1 }).lean();
    return new Set(rows.map((r) => r.course_id));
  });

export const groupsTag = (userId) => `groups:${userId}`;

/** Set of study group ids this user belongs to (cached; invalidated when membership changes). */
export const getMyGroupIds = async (userId) =>
  cached(`groups:${userId}`, { ttlMs: TTL_MS, tags: [groupsTag(userId)] }, async () => {
    const rows = await StudyGroup.find({ 'members.user_id': userId }, { _id: 0, group_id: 1 }).lean();
    return new Set(rows.map((r) => r.group_id));
  });

/** Course ids visible to this user, or null for "no restriction" (admins). */
export const getCourseScope = async (user) => {
  if (user.role === 'ADMIN') return null;
  return user.role === 'TEACHER' ? getOwnedCourseIds(user.user_id) : getEnrolledCourseIds(user.user_id);
};

/**
 * Mongo filter for things attached to a course or a study group. It lists what
 * canAccessScope() allows:
 *   group item   its members
 *   course item  the course's teacher and enrolled students
 *   neither      its owner and students (a teacher only works inside own courses)
 */
export const courseScopeFilter = async (user, ownerField) => {
  const scope = await getCourseScope(user);
  if (scope === null) return {};
  const groups = await getMyGroupIds(user.user_id);
  const or = [
    { [ownerField]: user.user_id, group_id: null },
    { course_id: { $in: [...scope] } },
    { group_id: { $in: [...groups] } }
  ];
  if (user.role === 'STUDENT') or.push({ course_id: null, group_id: null });
  return { $or: or };
};

/** May `user` use something with this course, group and owner? The one rule for REST and sockets. */
export const canAccessScope = async ({ course_id, group_id, owner_id }, user) => {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  // Before the owner check: someone who left a group loses what they started there.
  if (group_id) return (await getMyGroupIds(user.user_id)).has(group_id);
  if (owner_id === user.user_id) return true;
  if (!course_id) return user.role === 'STUDENT';
  return (await getCourseScope(user)).has(course_id);
};

/**
 * Where may this person create a classroom, whiteboard, poll or note?
 * Teachers: only in a course they teach. Students: their courses, their groups, or on their own.
 */
export const assertCanCreateIn = async ({ course_id, group_id }, user, { courseRequired = true } = {}) => {
  if (group_id && course_id) throw new AppError('Choose a course or a study group, not both', 400);
  if (group_id && !(await getMyGroupIds(user.user_id)).has(group_id)) throw new AppError('You are not a member of this study group', 403);
  if (course_id && !(await canAccessScope({ course_id }, user))) {
    throw new AppError(user.role === 'TEACHER' ? 'You can only do this in a course you teach' : 'You are not enrolled in this course', 403);
  }
  if (user.role === 'TEACHER' && courseRequired && !course_id && !group_id) throw new AppError('Choose one of your courses', 400);
};

/** Teachers may only teach the subjects they were approved for. Older accounts with none set are not limited. */
export const assertTeachesSubject = (category, user) => {
  if (user.role !== 'TEACHER' || !user.subjects?.length || user.subjects.includes(category)) return;
  throw new AppError(`You teach ${user.subjects.join(', ')}. Ask an admin to add ${category} to your subjects.`, 403);
};

/** Polls: teachers must never reach student-only polls. */
export const canAccessPoll = async (poll, user) => {
  if (!poll || !user) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'TEACHER' && poll.poll_type !== 'TEACHER') return false;
  return canAccessScope({ course_id: poll.course_id, owner_id: poll.created_by }, user);
};

const inMyGroup = async (note, user) => Boolean(note.group_id) && (await getMyGroupIds(user.user_id)).has(note.group_id);

/** Public notes, the owner, ADMIN, members of the note's group, or anyone it was shared with. */
export const canViewNote = async (note, user) => {
  if (!note || !user) return false;
  if (note.is_public || note.user_id === user.user_id || user.role === 'ADMIN' || await inMyGroup(note, user)) return true;
  return Boolean(await NoteCollaboration.exists({ note_id: note.note_id, shared_with: user.user_id }));
};

/** The owner, ADMIN, members of the note's group, or a collaborator with EDIT permission. */
export const canEditNote = async (note, user) => {
  if (!note || !user) return false;
  if (note.user_id === user.user_id || user.role === 'ADMIN' || await inMyGroup(note, user)) return true;
  return Boolean(await NoteCollaboration.exists({
    note_id: note.note_id, shared_with: user.user_id, permission_level: 'EDIT'
  }));
};

import Course from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import NoteCollaboration from '../models/NoteCollaboration.js';
import { cached } from '../utils/cache.js';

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

/** Course ids visible to this user, or null for "no restriction" (admins). */
export const getCourseScope = async (user) => {
  if (user.role === 'ADMIN') return null;
  return user.role === 'TEACHER' ? getOwnedCourseIds(user.user_id) : getEnrolledCourseIds(user.user_id);
};

/** Mongo filter for course-scoped collections: unscoped items, own items, or items in my courses. */
export const courseScopeFilter = async (user, ownerField) => {
  const scope = await getCourseScope(user);
  if (scope === null) return {};
  return { $or: [{ course_id: null }, { [ownerField]: user.user_id }, { course_id: { $in: [...scope] } }] };
};

/**
 * May `user` access something attached to `courseId` (whiteboard, chat, live session)?
 * No course = any signed-in user. ADMIN and the resource owner always may.
 */
export const canAccessCourseScope = async (courseId, ownerId, user) => {
  if (!user) return false;
  if (user.role === 'ADMIN' || ownerId === user.user_id) return true;
  if (!courseId) return true;
  const scope = await getCourseScope(user);
  return scope === null || scope.has(courseId);
};

/** Polls: teachers must never reach student-only polls. */
export const canAccessPoll = async (poll, user) => {
  if (!poll || !user) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'TEACHER' && poll.poll_type !== 'TEACHER') return false;
  return canAccessCourseScope(poll.course_id, poll.created_by, user);
};

/** Public notes, the owner, ADMIN, or anyone the note was shared with. */
export const canViewNote = async (note, user) => {
  if (!note || !user) return false;
  if (note.is_public || note.user_id === user.user_id || user.role === 'ADMIN') return true;
  return Boolean(await NoteCollaboration.exists({ note_id: note.note_id, shared_with: user.user_id }));
};

/** The owner, ADMIN, or a collaborator with EDIT permission. */
export const canEditNote = async (note, user) => {
  if (!note || !user) return false;
  if (note.user_id === user.user_id || user.role === 'ADMIN') return true;
  return Boolean(await NoteCollaboration.exists({
    note_id: note.note_id, shared_with: user.user_id, permission_level: 'EDIT'
  }));
};

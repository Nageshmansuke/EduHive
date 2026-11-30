import Course from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import NoteCollaboration from '../models/NoteCollaboration.js';

/**
 * Check whether `user` may access a course-scoped resource (whiteboard,
 * session chat, live session). Unscoped resources (`!courseId`) are open
 * to any authenticated user; ADMIN and the resource owner always have access.
 */
export const canAccessCourseScope = async (courseId, ownerId, user) => {
  if (!user) return false;
  if (user.role === 'ADMIN' || ownerId === user.user_id) return true;
  if (!courseId) return true;

  if (user.role === 'STUDENT') {
    const enrollment = await Enrollment.findOne(
      { course_id: courseId, user_id: user.user_id },
      { _id: 1 }
    );
    return !!enrollment;
  }

  if (user.role === 'TEACHER') {
    const course = await Course.findOne(
      { course_id: courseId },
      { _id: 0, course_id: 1, instructor_id: 1, status: 1 }
    );
    return !!course && course.instructor_id === user.user_id;
  }

  return false;
};

/**
 * Check whether `user` may view/vote/join a poll.
 * Teachers must never access student-only polls.
 */
export const canAccessPoll = async (poll, user) => {
  if (!poll || !user) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role === 'TEACHER' && poll.poll_type !== 'TEACHER') return false;
  if (!poll.course_id) return true;

  if (user.role === 'STUDENT') {
    const enrollment = await Enrollment.findOne(
      { course_id: poll.course_id, user_id: user.user_id },
      { _id: 1 }
    );
    return !!enrollment;
  }

  if (user.role === 'TEACHER') {
    const course = await Course.findOne(
      { course_id: poll.course_id },
      { _id: 0, course_id: 1, instructor_id: 1, status: 1 }
    );
    return !!course && (course.instructor_id === user.user_id || poll.created_by === user.user_id);
  }

  return false;
};

/**
 * Check whether `user` may view a study note or its protected file/attachments:
 * public notes, note owner, ADMIN, or an explicit NoteCollaboration recipient.
 */
export const canViewNote = async (note, user) => {
  if (!note || !user) return false;
  if (note.is_public || note.user_id === user.user_id || user.role === 'ADMIN') {
    return true;
  }
  const collab = await NoteCollaboration.findOne(
    { note_id: note.note_id, shared_with: user.user_id },
    { _id: 1 }
  );
  return !!collab;
};

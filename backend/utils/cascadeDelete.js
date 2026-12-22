import fs from 'fs';
import User from '../models/User.js';
import Course from '../models/Course.js';
import Content from '../models/Content.js';
import StudyNote from '../models/StudyNote.js';
import NoteCollaboration from '../models/NoteCollaboration.js';
import FileAttachment from '../models/FileAttachment.js';
import StudyGroup from '../models/StudyGroup.js';
import UserProgress from '../models/UserProgress.js';
import LeaderboardEntry from '../models/LeaderboardEntry.js';
import UserSession from '../models/UserSession.js';
import Enrollment from '../models/Enrollment.js';
import ChatMessage from '../models/ChatMessage.js';
import SavedSummary from '../models/SavedSummary.js';
import AiUsage from '../models/AiUsage.js';
import { invalidateTags } from './cache.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import { clearWhiteboardState } from '../services/whiteboardState.js';
import { isPathInsideUploads, unlinkUploadIfUnused } from '../middleware/upload.js';

const unlinkSafePathQuiet = async (filePath) => {
  if (!filePath || !isPathInsideUploads(filePath)) return;
  try {
    await fs.promises.unlink(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Failed to remove file:', filePath, err.message);
  }
};

const cleanupContentFiles = async (items) => {
  for (const item of items) {
    if (item.file_url) {
      await unlinkUploadIfUnused(item.file_url);
    } else if (item.file_path) {
      await unlinkSafePathQuiet(item.file_path);
    }
  }
};

/**
 * Deletes a course, its content items, and their physical files.
 * Shared by routes/courses.js (owner-initiated delete) and the admin
 * user-deletion cascade below, so the two paths can't drift.
 */
export const deleteCourseCascade = async (course_id) => {
  const orphanedContent = await Content.find({ course_id }, { file_url: 1, file_path: 1 });
  await Content.deleteMany({ course_id });
  await cleanupContentFiles(orphanedContent);
  await Enrollment.deleteMany({ course_id });
  await Course.deleteOne({ course_id });
  invalidateTags('courses', 'course-list');
  return { removed_content: orphanedContent.length };
};

/**
 * Deletes a note, its collaborations/attachments, and their physical files.
 * Shared by routes/notes.js (owner-initiated delete) and the admin
 * user-deletion cascade below.
 */
export const deleteNoteCascade = async (note_id) => {
  const note = await StudyNote.findOne({ note_id }, { _id: 0, file_url: 1 });
  const orphanedAttachments = await FileAttachment.find({ note_id }, { file_url: 1 });

  await StudyNote.deleteOne({ note_id });
  await NoteCollaboration.deleteMany({ note_id });
  await FileAttachment.deleteMany({ note_id });

  if (note?.file_url) await unlinkUploadIfUnused(note.file_url);
  for (const att of orphanedAttachments) {
    if (att.file_url) await unlinkUploadIfUnused(att.file_url);
  }

  return { removed_attachments: orphanedAttachments.length };
};

/**
 * Full cleanup for a deleted user account (admin-initiated). Historical
 * activity records that other users depend on for context (poll votes,
 * session chat messages) are intentionally left in place
 * with the user_id as-is - deleting them would corrupt other users' view of
 * shared history (e.g. a poll's vote counts, a session's chat transcript).
 * What we do clean up is:
 *  - resources the user exclusively owns (their courses, their notes) via
 *    the same cascades used when a user deletes their own resource
 *  - group memberships (a ghost member entry would occupy a capacity slot
 *    forever with no way for anyone to remove it)
 *  - purely account-scoped rows that become meaningless once the account
 *    is gone (active sessions, progress doc, leaderboard entry)
 */
export const deleteUserCascade = async (user_id) => {
  const targetUser = await User.findOne({ user_id }, { _id: 0, picture: 1 });

  const ownedCourses = await Course.find({ instructor_id: user_id }, { course_id: 1 });
  if (ownedCourses.length > 0) {
    const courseIds = ownedCourses.map((c) => c.course_id);
    const orphanedContent = await Content.find({ course_id: { $in: courseIds } }, { file_url: 1, file_path: 1 });
    await Content.deleteMany({ course_id: { $in: courseIds } });
    await cleanupContentFiles(orphanedContent);
    await Enrollment.deleteMany({ course_id: { $in: courseIds } });
    await Course.deleteMany({ course_id: { $in: courseIds } });
  }

  const ownedNotes = await StudyNote.find({ user_id }, { note_id: 1, file_url: 1 });
  if (ownedNotes.length > 0) {
    const noteIds = ownedNotes.map((n) => n.note_id);
    const orphanedAttachments = await FileAttachment.find({ note_id: { $in: noteIds } }, { file_url: 1 });

    await StudyNote.deleteMany({ note_id: { $in: noteIds } });
    await NoteCollaboration.deleteMany({ note_id: { $in: noteIds } });
    await FileAttachment.deleteMany({ note_id: { $in: noteIds } });

    for (const note of ownedNotes) {
      if (note.file_url) await unlinkUploadIfUnused(note.file_url);
    }
    for (const att of orphanedAttachments) {
      if (att.file_url) await unlinkUploadIfUnused(att.file_url);
    }
  }

  const ownedWhiteboards = await WhiteboardSession.find({ created_by: user_id }, { session_id: 1, snapshot_url: 1 });
  if (ownedWhiteboards.length > 0) {
    ownedWhiteboards.forEach((wb) => clearWhiteboardState(wb.session_id));
    await WhiteboardSession.deleteMany({ created_by: user_id });
    for (const wb of ownedWhiteboards) {
      if (wb.snapshot_url) await unlinkUploadIfUnused(wb.snapshot_url);
    }
  }

  // Also drop any note-sharing grants where this user was the recipient.
  await NoteCollaboration.deleteMany({ shared_with: user_id });

  await StudyGroup.updateMany(
    { 'members.user_id': user_id },
    { $pull: { members: { user_id } } }
  );

  // Their seats in other people's courses, and their private AI data.
  const seats = await Enrollment.find({ user_id }, { _id: 0, course_id: 1 }).lean();
  await Enrollment.deleteMany({ user_id });
  await Course.updateMany({ course_id: { $in: seats.map((s) => s.course_id) } }, { $inc: { enrolled_students: -1 } });
  await Promise.all([ChatMessage.deleteMany({ user_id }), SavedSummary.deleteMany({ user_id }), AiUsage.deleteMany({ user_id })]);

  await UserProgress.deleteOne({ user_id });
  await LeaderboardEntry.deleteOne({ user_id });
  await UserSession.deleteMany({ user_id });

  if (targetUser?.picture && targetUser.picture.startsWith('/uploads/avatars/')) {
    await unlinkUploadIfUnused(targetUser.picture, { excludeUserId: user_id });
  }

  return {
    removed_courses: ownedCourses.length,
    removed_notes: ownedNotes.length,
    removed_whiteboards: ownedWhiteboards.length
  };
};

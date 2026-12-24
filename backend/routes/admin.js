import express from 'express';
import User from '../models/User.js';
import Course from '../models/Course.js';
import Poll from '../models/Poll.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import StudyNote from '../models/StudyNote.js';
import SessionChat from '../models/SessionChat.js';
import AuditLog from '../models/AuditLog.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { changeRoleBodySchema, paginationQuerySchema, setSubjectsBodySchema, teacherDecisionBodySchema } from '../schemas/validation.js';
import { deleteUserCascade, deleteNoteCascade } from '../utils/cascadeDelete.js';
import { revokeAllSessions, userTag } from '../services/authService.js';
import { invalidateTags } from '../utils/cache.js';
import { parsePagination, applyPaginationHeaders, slicePaginatedDocs } from '../utils/pagination.js';

const router = express.Router();

const recordAudit = async (actor, action, target_type, target_id, details = {}) => {
  try {
    await AuditLog.create({
      actor_id: actor.user_id,
      actor_name: actor.name,
      actor_role: actor.role,
      action,
      target_type,
      target_id,
      details
    });
  } catch (err) {
    console.error('Audit log write failed:', err.message);
  }
};

router.get('/users', verifyToken, checkPermission('ADMIN'), validate({ query: paginationQuerySchema }), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query);
    const docs = await User.find({}, { _id: 0, password: 0 })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit + 1);
    const { items: users, hasMore } = slicePaginatedDocs(docs, limit);
    applyPaginationHeaders(res, { page, limit, hasMore });
    return res.status(200).json(users);
  } catch (error) {
    return next(error);
  }
});

// People who registered as a teacher, oldest first.
router.get('/teacher-requests', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const rows = await User.find({ 'teacher_request.status': 'PENDING' }, { _id: 0, user_id: 1, name: 1, email: 1, teacher_request: 1 })
      .sort({ 'teacher_request.requested_at': 1 }).limit(100).lean();
    return res.status(200).json(rows);
  } catch (error) {
    return next(error);
  }
});

router.patch('/teacher-requests/:user_id', verifyToken, checkPermission('ADMIN'), validate({ body: teacherDecisionBodySchema }), async (req, res, next) => {
  try {
    const { user_id } = req.params;
    const { decision } = req.body;
    // The PENDING filter means two admins deciding at once cannot both win.
    const user = await User.findOne({ user_id, 'teacher_request.status': 'PENDING' });
    if (!user) return res.status(404).json({ error: 'This request was already handled' });
    const { subjects } = user.teacher_request;
    const updated = await User.findOneAndUpdate(
      { user_id, 'teacher_request.status': 'PENDING' },
      { $set: {
        'teacher_request.status': decision, 'teacher_request.decided_at': new Date(), updated_at: new Date(),
        ...(decision === 'APPROVED' ? { role: 'TEACHER', subjects, tier: null } : {})
      } },
      { returnDocument: 'after', projection: { _id: 0, password: 0 } }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'This request was already handled' });
    if (decision === 'APPROVED') {
      await revokeAllSessions(req.io, user_id); // sign in again, now as a teacher
      invalidateTags('leaderboard');
    } else invalidateTags(userTag(user_id));
    await recordAudit(req.user, `TEACHER_${decision}`, 'USER', user_id, { email: updated.email, subjects });
    return res.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
});

router.patch('/users/:user_id/subjects', verifyToken, checkPermission('ADMIN'), validate({ body: setSubjectsBodySchema }), async (req, res, next) => {
  try {
    const { user_id } = req.params;
    const { subjects } = req.body;
    const updated = await User.findOneAndUpdate(
      { user_id, role: 'TEACHER' }, { $set: { subjects, updated_at: new Date() } }, { returnDocument: 'after', projection: { _id: 0, password: 0 } }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Teacher not found' });
    invalidateTags(userTag(user_id));
    await recordAudit(req.user, 'SET_SUBJECTS', 'USER', user_id, { subjects });
    return res.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
});

router.patch('/users/:user_id/role', verifyToken, checkPermission('ADMIN'), validate({ body: changeRoleBodySchema }), async (req, res, next) => {
  try {
    const { role, subjects } = req.body;

    // An admin changing their *own* role - especially demoting themselves -
    // is almost always a misclick, not an intentional action, and if it's
    // the only admin account it would lock the whole system out of the
    // admin panel with no way back in short of a direct DB edit.
    if (req.params.user_id === req.user.user_id) {
      return res.status(400).json({ error: 'Cannot change your own role. Ask another admin to do it.' });
    }

    const user = await User.findOne({ user_id: req.params.user_id });
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (user.role === 'ADMIN' && role !== 'ADMIN') {
      const adminCount = await User.countDocuments({ role: 'ADMIN' });
      if (adminCount <= 1) {
        return res.status(400).json({ error: 'Cannot demote the last remaining admin' });
      }
    }

    user.role = role;
    if (role === 'TEACHER') {
      user.subjects = subjects || (user.subjects?.length ? user.subjects : user.teacher_request?.subjects) || [];
      if (user.teacher_request?.status === 'PENDING') user.teacher_request.status = 'APPROVED';
    }
    // Achievement tiers are student-only — clear when leaving STUDENT,
    // initialize BRONZE when becoming a student.
    if (role === 'STUDENT') {
      if (!user.tier) user.tier = 'BRONZE';
      user.updateTier();
    } else {
      user.tier = null;
    }
    user.updated_at = new Date();
    await user.save();

    // New permissions apply at once: old sessions and sockets carry the old role.
    await revokeAllSessions(req.io, user.user_id);
    invalidateTags('leaderboard');
    await recordAudit(req.user, 'CHANGE_ROLE', 'USER', user.user_id, { new_role: role, email: user.email });

    const { _id, password, ...updated } = user.toObject();
    return res.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
});

router.delete('/users/:user_id', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    if (req.params.user_id === req.user.user_id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    const user = await User.findOne({ user_id: req.params.user_id }, { _id: 0, role: 1, email: 1 });
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (user.role === 'ADMIN') {
      const adminCount = await User.countDocuments({ role: 'ADMIN' });
      if (adminCount <= 1) {
        return res.status(400).json({ error: 'Cannot delete the last remaining admin' });
      }
    }

    // Previously this only deleted the User document, leaving behind
    // orphaned courses/notes (with their physical files never cleaned up),
    // ghost entries in study group member lists, and a dangling progress/
    // leaderboard/session record for a user that no longer exists.
    const cascadeResult = await deleteUserCascade(req.params.user_id);
    await User.deleteOne({ user_id: req.params.user_id });
    await revokeAllSessions(req.io, req.params.user_id);
    invalidateTags('courses', 'course-list', 'leaderboard');

    await recordAudit(req.user, 'DELETE_USER', 'USER', req.params.user_id, {
      target_email: user.email,
      target_role: user.role
    });

    return res.status(200).json({ message: 'User deleted', ...cascadeResult });
  } catch (error) {
    return next(error);
  }
});

router.patch('/users/:user_id/block', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const { is_blocked, reason } = req.body;
    if (req.params.user_id === req.user.user_id) {
      return res.status(400).json({ error: 'Cannot block your own admin account' });
    }

    const user = await User.findOne({ user_id: req.params.user_id });
    if (!user) return res.status(404).json({ error: 'User not found' });

    if (user.role === 'ADMIN' && is_blocked) {
      const adminCount = await User.countDocuments({ role: 'ADMIN', is_blocked: { $ne: true } });
      if (adminCount <= 1) {
        return res.status(400).json({ error: 'Cannot block the last active administrator' });
      }
    }

    user.is_blocked = !!is_blocked;
    user.blocked_reason = !!is_blocked ? (String(reason || '').trim().slice(0, 300) || 'Suspended by administrator') : '';
    user.updated_at = new Date();
    await user.save();

    if (user.is_blocked) {
      req.io.to(`user:${user.user_id}`).emit('account_blocked', { error: 'Account suspended', message: user.blocked_reason });
    }
    await revokeAllSessions(req.io, user.user_id);

    await recordAudit(
      req.user,
      user.is_blocked ? 'BLOCK_USER' : 'UNBLOCK_USER',
      'USER',
      user.user_id,
      { reason: user.blocked_reason, email: user.email }
    );

    const { _id, password, ...updated } = user.toObject();
    return res.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
});

router.get('/audit-logs', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const logs = await AuditLog.find({}, { _id: 0 }).sort({ created_at: -1 }).limit(100);
    return res.status(200).json(logs);
  } catch (error) {
    return next(error);
  }
});

router.delete('/notes/:note_id', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id });
    if (!note) return res.status(404).json({ error: 'Note not found' });

    const { removed_attachments } = await deleteNoteCascade(req.params.note_id);
    await recordAudit(req.user, 'MODERATE_DELETE_NOTE', 'STUDY_NOTE', req.params.note_id, {
      title: note.title,
      owner_id: note.user_id
    });
    return res.status(200).json({ message: 'Note removed by moderator', removed_attachments });
  } catch (error) {
    return next(error);
  }
});

router.delete('/polls/:poll_id', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const poll = await Poll.findOne({ poll_id: req.params.poll_id });
    if (!poll) return res.status(404).json({ error: 'Poll not found' });

    await Poll.deleteOne({ poll_id: req.params.poll_id });
    await recordAudit(req.user, 'MODERATE_DELETE_POLL', 'POLL', req.params.poll_id, {
      question: poll.question
    });
    return res.status(200).json({ message: 'Poll removed by moderator' });
  } catch (error) {
    return next(error);
  }
});

router.get('/analytics', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const [
      totalUsers,
      studentCount,
      teacherCount,
      adminCount,
      totalCourses,
      approvedCourses,
      pendingCourses,
      totalPolls,
      activePolls,
      totalWhiteboards,
      activeWhiteboards,
      totalNotes,
      totalMessages,
      recentUsers
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ role: 'STUDENT' }),
      User.countDocuments({ role: 'TEACHER' }),
      User.countDocuments({ role: 'ADMIN' }),
      Course.countDocuments(),
      Course.countDocuments({ status: 'APPROVED' }),
      Course.countDocuments({ status: 'PENDING' }),
      Poll.countDocuments(),
      Poll.countDocuments({ is_active: true }),
      WhiteboardSession.countDocuments(),
      WhiteboardSession.countDocuments({ is_active: true }),
      StudyNote.countDocuments(),
      SessionChat.countDocuments(),
      User.find({}, { _id: 0, password: 0 }).sort({ created_at: -1 }).limit(10)
    ]);

    return res.status(200).json({
      users: { total: totalUsers, students: studentCount, teachers: teacherCount, admins: adminCount },
      courses: { total: totalCourses, approved: approvedCourses, pending: pendingCourses },
      polls: { total: totalPolls, active: activePolls },
      whiteboards: { total: totalWhiteboards, active: activeWhiteboards },
      notes: { total: totalNotes },
      messages: { total: totalMessages },
      recent_users: recentUsers
    });
  } catch (error) {
    return next(error);
  }
});

export default router;

import express from 'express';
import fs from 'fs';
import bcrypt from 'bcrypt';
import Enrollment from '../models/Enrollment.js';
import User from '../models/User.js';
import { getOwnedCourseIds } from '../services/accessService.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { passwordLimiter, uploadLimiter } from '../middleware/rateLimiters.js';
import { updateProfileBodySchema } from '../schemas/validation.js';
import { awardPoints } from '../utils/gamification.js';
import { revokeAllSessions, userTag } from '../services/authService.js';
import { invalidateTags } from '../utils/cache.js';
import { avatarUpload, getPublicFileUrl, unlinkUploadIfUnused, assertFileContent, IMAGE_KINDS } from '../middleware/upload.js';

const router = express.Router();

const MAX_MANUAL_AWARD = 500;

router.get('/profile', verifyToken, async (req, res, next) => {
  try {
    const user = await User.findOne({ user_id: req.user.user_id }, { _id: 0, password: 0 });
    return res.status(200).json(user);
  } catch (error) {
    return next(error);
  }
});

router.patch('/profile', verifyToken, validate({ body: updateProfileBodySchema }), async (req, res, next) => {
  try {
    const { name, picture, bio, institution, subject_specialty, preferences } = req.body;
    const user = await User.findOne({ user_id: req.user.user_id });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (name !== undefined && name.trim()) user.name = name.trim();
    if (picture !== undefined) user.picture = picture;
    if (bio !== undefined) user.bio = String(bio).slice(0, 500);
    if (institution !== undefined) user.institution = String(institution).slice(0, 150);
    if (subject_specialty !== undefined && (user.role === 'TEACHER' || user.role === 'ADMIN')) {
      user.subject_specialty = String(subject_specialty).slice(0, 150);
    }
    if (preferences && typeof preferences === 'object') {
      user.preferences = {
        email_notifications: preferences.email_notifications !== undefined
          ? !!preferences.email_notifications
          : user.preferences?.email_notifications ?? true,
        study_reminders: preferences.study_reminders !== undefined
          ? !!preferences.study_reminders
          : user.preferences?.study_reminders ?? true
      };
    }
    user.updated_at = new Date();

    await user.save();
    invalidateTags(userTag(user.user_id));

    const { _id, password, ...updatedUser } = user.toObject();
    return res.status(200).json(updatedUser);
  } catch (error) {
    return next(error);
  }
});

router.post('/profile/avatar', verifyToken, uploadLimiter, (req, res, next) => {
  avatarUpload.single('avatar')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) {
        const status = uploadErr.status || (uploadErr.code === 'LIMIT_FILE_SIZE' ? 413 : 400);
        return res.status(status).json({
          error: uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Image is too large (max 5MB)'
            : (uploadErr.message || 'Failed to upload profile picture')
        });
      }

      if (!req.file) {
        return res.status(400).json({ error: 'Image file is required' });
      }
      await assertFileContent(req.file, IMAGE_KINDS);

      const user = await User.findOne({ user_id: req.user.user_id });
      if (!user) {
        fs.unlink(req.file.path, () => {});
        return res.status(404).json({ error: 'User not found' });
      }

      const oldPicture = user.picture;
      user.picture = getPublicFileUrl(req.file);
      user.updated_at = new Date();
      await user.save();
      invalidateTags(userTag(user.user_id));

      if (oldPicture && oldPicture.startsWith('/uploads/avatars/') && oldPicture !== user.picture) {
        await unlinkUploadIfUnused(oldPicture);
      }

      const { _id, password, ...updatedUser } = user.toObject();
      return res.status(200).json(updatedUser);
    } catch (error) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return next(error);
    }
  });
});

router.post('/change-password', verifyToken, passwordLimiter, async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body;
    if (typeof current_password !== 'string' || typeof new_password !== 'string' || !current_password || !new_password) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }
    // bcrypt only reads the first 72 bytes, so longer passwords would be silently truncated.
    if (new_password.length < 8 || Buffer.byteLength(new_password) > 72) {
      return res.status(400).json({ error: 'New password must be 8 to 72 characters long' });
    }

    const user = await User.findOne({ user_id: req.user.user_id });
    if (!user || !user.password) {
      return res.status(400).json({ error: 'Password change is not available for this account' });
    }

    const matches = await bcrypt.compare(current_password, user.password);
    if (!matches) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    user.password = new_password;
    user.updated_at = new Date();
    await user.save();

    // A stolen session must not survive a password change; the current one stays.
    await revokeAllSessions(req.io, user.user_id, { exceptTokenHash: req.tokenHash });

    return res.status(200).json({ message: 'Password updated. Other devices have been signed out.' });
  } catch (error) {
    return next(error);
  }
});

// Manual point award tool for TEACHER/ADMIN only. Regular point gains for
// students happen automatically and server-side (poll votes, completing
// content, quizzes, notes - see utils/gamification.js) so this is strictly
// for instructor bonuses, capped to prevent abuse even by trusted roles.
router.post('/:user_id/add-points', verifyToken, checkPermission('TEACHER', 'ADMIN'), async (req, res, next) => {
  try {
    const { points, reason } = req.body;
    const targetUserId = req.params.user_id;

    if (!Number.isInteger(points) || points <= 0 || points > MAX_MANUAL_AWARD) {
      return res.status(400).json({ error: `Points must be a whole number between 1 and ${MAX_MANUAL_AWARD}` });
    }

    if (typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ error: 'A reason is required for manual point awards' });
    }

    const targetUser = await User.findOne({ user_id: targetUserId, role: 'STUDENT' }, { _id: 0, user_id: 1 });
    if (!targetUser) {
      return res.status(404).json({ error: 'Student not found' });
    }
    if (req.user.role === 'TEACHER') {
      const mine = [...(await getOwnedCourseIds(req.user.user_id))];
      if (!(await Enrollment.exists({ user_id: targetUserId, course_id: { $in: mine } }))) {
        return res.status(403).json({ error: 'You can only reward students in your own courses' });
      }
    }

    const result = await awardPoints(targetUserId, points, reason.trim());

    return res.status(200).json({
      message: 'Points added successfully',
      ...result
    });
  } catch (error) {
    return next(error);
  }
});

export default router;

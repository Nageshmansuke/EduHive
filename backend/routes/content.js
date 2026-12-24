import express from 'express';
import fs from 'fs';
import Content from '../models/Content.js';
import Course from '../models/Course.js';
import { getEnrolledCourseIds } from '../services/accessService.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { uploadLimiter } from '../middleware/rateLimiters.js';
import { upload, getPublicFileUrl, isPathInsideUploads, unlinkUploadIfUnused, assertFileContent } from '../middleware/upload.js';

const router = express.Router();

// Lessons waiting for approval, oldest first. Must stay above '/:course_id'.
router.get('/pending', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const items = await Content.find({ status: 'PENDING' }, { _id: 0, __v: 0, file_path: 0 }).sort({ created_at: 1 }).limit(100).lean();
    const courses = await Course.find(
      { course_id: { $in: items.map((i) => i.course_id) } }, { _id: 0, course_id: 1, title: 1, instructor_name: 1 }
    ).lean();
    const byId = new Map(courses.map((c) => [c.course_id, c]));
    return res.status(200).json(items.map((i) => ({
      ...i, course_title: byId.get(i.course_id)?.title || 'Unknown course', instructor_name: byId.get(i.course_id)?.instructor_name || ''
    })));
  } catch (error) {
    return next(error);
  }
});

router.get('/:course_id', verifyToken, async (req, res, next) => {
  try {
    const course = await Course.findOne({ course_id: req.params.course_id }, { _id: 0, course_id: 1, instructor_id: 1, status: 1 });
    if (!course) {
      return res.status(404).json({ error: 'Course not found' });
    }

    const isOwnerOrAdmin =
      req.user.role === 'ADMIN' || course.instructor_id === req.user.user_id;

    const query = { course_id: req.params.course_id };

    if (!isOwnerOrAdmin) {
      if (course.status !== 'APPROVED' || req.user.role === 'TEACHER') {
        return res.status(403).json({ error: 'Course not available' });
      }

      if (req.user.role === 'STUDENT') {
        const enrolled = await getEnrolledCourseIds(req.user.user_id);
        if (!enrolled.has(course.course_id)) {
          return res.status(403).json({ error: 'Enroll in this course to access its content' });
        }
      }

      query.status = 'APPROVED';
    }

    const contents = await Content.find(query, { _id: 0, file_path: 0 }).sort({ order: 1, created_at: 1 }).lean();
    return res.status(200).json(contents);
  } catch (error) {
    return next(error);
  }
});

router.post('/', verifyToken, checkPermission('TEACHER', 'ADMIN'), uploadLimiter, upload.single('file'), async (req, res, next) => {
  try {
    const { course_id, title, description, type, order } = req.body;

    if (!course_id || !title || typeof type !== 'string' || !req.file) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Missing required fields or file' });
    }

    const course = await Course.findOne({ course_id }, { _id: 0, course_id: 1, instructor_id: 1, status: 1 });
    if (!course) {
      fs.unlink(req.file.path, () => {});
      return res.status(404).json({ error: 'Course not found' });
    }

    // Only the course's own instructor (or a platform admin) may add content
    // to it - previously any TEACHER could upload into any course_id.
    if (course.instructor_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: 'Not authorized to add content to this course' });
    }

    if (!['VIDEO', 'PDF', 'MARKDOWN'].includes(type.toUpperCase())) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Type must be one of VIDEO, PDF, MARKDOWN' });
    }
    // The file itself must match the declared type, not just its name.
    await assertFileContent(req.file, { VIDEO: ['mp4', 'webm'], PDF: ['pdf'], MARKDOWN: ['md', 'txt'] }[type.toUpperCase()]);

    const content = new Content({
      course_id,
      title,
      description,
      type: type.toUpperCase(),
      file_path: req.file.path,
      file_url: getPublicFileUrl(req.file),
      order: order || 0,
      uploaded_by: req.user.user_id,
      status: req.user.role === 'ADMIN' ? 'APPROVED' : 'PENDING'
    });

    await content.save();

    const { _id, file_path, ...savedContent } = content.toObject();
    return res.status(201).json(savedContent);
  } catch (error) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return next(error);
  }
});

router.delete('/:content_id', verifyToken, checkPermission('TEACHER', 'ADMIN'), async (req, res, next) => {
  try {
    const content = await Content.findOne({ content_id: req.params.content_id });
    if (!content) {
      return res.status(404).json({ error: 'Content not found' });
    }

    if (content.uploaded_by !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized to delete this content' });
    }

    await Content.deleteOne({ content_id: req.params.content_id });

    if (content.file_url) {
      await unlinkUploadIfUnused(content.file_url);
    } else if (content.file_path && isPathInsideUploads(content.file_path)) {
      fs.unlink(content.file_path, (err) => {
        if (err && err.code !== 'ENOENT') console.error('Failed to remove content file:', err.message);
      });
    }

    return res.status(200).json({ message: 'Content deleted successfully' });
  } catch (error) {
    return next(error);
  }
});

router.patch('/:content_id/status', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const { status } = req.body;

    if (!['APPROVED', 'REJECTED', 'PENDING'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const content = await Content.findOne({ content_id: req.params.content_id });

    if (!content) {
      return res.status(404).json({ error: 'Content not found' });
    }

    content.status = status;
    await content.save();

    const { _id, file_path, ...updatedContent } = content.toObject();
    return res.status(200).json(updatedContent);
  } catch (error) {
    return next(error);
  }
});

export default router;

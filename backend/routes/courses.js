import express from 'express';
import Course, { COURSE_CATEGORIES } from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  paginationQuerySchema,
  courseIdParamsSchema,
  createCourseBodySchema,
  updateCourseBodySchema
} from '../schemas/validation.js';
import { deleteCourseCascade } from '../utils/cascadeDelete.js';
import { parsePagination, applyPaginationHeaders, slicePaginatedDocs } from '../utils/pagination.js';

const router = express.Router();

router.get('/categories', verifyToken, (req, res) => {
  return res.status(200).json(COURSE_CATEGORIES);
});

router.get('/', verifyToken, validate({ query: paginationQuerySchema }), async (req, res, next) => {
  try {
    const { status, mine } = req.query;
    const query = {};

    if (mine === 'true') {
      query.instructor_id = req.user.user_id;
    } else if (req.user.role === 'ADMIN') {
      if (status) query.status = status;
    } else {
      query.status = 'APPROVED';
    }

    const { page, limit, skip } = parsePagination(req.query);
    const docs = await Course.find(query, { _id: 0 })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit + 1);
    const { items: courses, hasMore } = slicePaginatedDocs(docs, limit);
    applyPaginationHeaders(res, { page, limit, hasMore });

    if (req.user.role === 'STUDENT') {
      const enrollments = await Enrollment.find({ user_id: req.user.user_id }, { course_id: 1 });
      const enrolledSet = new Set(enrollments.map((e) => e.course_id));
      return res.status(200).json(
        courses.map((c) => ({ ...c.toObject(), is_enrolled: enrolledSet.has(c.course_id) }))
      );
    }
    return res.status(200).json(courses);
  } catch (error) {
    return next(error);
  }
});

router.get('/enrolled/mine', verifyToken, checkPermission('STUDENT'), async (req, res, next) => {
  try {
    const enrollments = await Enrollment.find({ user_id: req.user.user_id }, { _id: 0 }).sort({ enrolled_at: -1 });
    const courseIds = enrollments.map((e) => e.course_id);
    const courses = await Course.find({ course_id: { $in: courseIds }, status: 'APPROVED' }, { _id: 0 });
    return res.status(200).json(courses.map((c) => ({ ...c.toObject(), is_enrolled: true })));
  } catch (error) {
    return next(error);
  }
});

router.post('/:course_id/enroll', verifyToken, checkPermission('STUDENT'), async (req, res, next) => {
  try {
    const course = await Course.findOne({ course_id: req.params.course_id });
    if (!course) return res.status(404).json({ error: 'Course not found' });
    if (course.status !== 'APPROVED') {
      return res.status(403).json({ error: 'Only approved courses are open for enrollment' });
    }

    const existing = await Enrollment.findOne({ course_id: course.course_id, user_id: req.user.user_id }, { _id: 1 });
    if (existing) {
      return res.status(200).json({ message: 'Already enrolled', enrolled: true });
    }

    await Enrollment.create({ course_id: course.course_id, user_id: req.user.user_id });
    const count = await Enrollment.countDocuments({ course_id: course.course_id });
    course.enrolled_students = count;
    await course.save();

    return res.status(201).json({ message: 'Enrolled successfully', enrolled: true, enrolled_students: count });
  } catch (error) {
    return next(error);
  }
});

router.patch('/:course_id', verifyToken, checkPermission('TEACHER', 'ADMIN'), validate({ params: courseIdParamsSchema, body: updateCourseBodySchema }), async (req, res, next) => {
  try {
    const course = await Course.findOne({ course_id: req.params.course_id });
    if (!course) return res.status(404).json({ error: 'Course not found' });
    if (course.instructor_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized to edit this course' });
    }

    const { title, description, category, thumbnail } = req.body;
    if (title !== undefined && title.trim()) course.title = title.trim();
    if (description !== undefined && description.trim()) course.description = description.trim();
    if (category !== undefined && category.trim()) {
      const cleanCategory = category.trim();
      if (!COURSE_CATEGORIES.includes(cleanCategory)) {
        return res.status(400).json({ error: 'Invalid course category' });
      }
      course.category = cleanCategory;
    }
    if (thumbnail !== undefined) course.thumbnail = thumbnail;
    course.updated_at = new Date();
    await course.save();

    const { _id, ...updated } = course.toObject();
    return res.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
});

router.get('/:course_id', verifyToken, async (req, res, next) => {
  try {
    const course = await Course.findOne({ course_id: req.params.course_id }, { _id: 0 });
    
    if (!course) {
      return res.status(404).json({ error: 'Course not found' });
    }

    if (course.status !== 'APPROVED' && req.user.role === 'STUDENT') {
      return res.status(403).json({ error: 'Course not available' });
    }

    return res.status(200).json(course);
  } catch (error) {
    return next(error);
  }
});

router.post('/', verifyToken, checkPermission('TEACHER', 'ADMIN'), validate({ body: createCourseBodySchema }), async (req, res, next) => {
  try {
    const { title, description, thumbnail, category } = req.body;

    if (!title || !description) {
      return res.status(400).json({ error: 'Title and description are required' });
    }

    const resolvedCategory = category ? String(category).trim() : 'General';
    if (!COURSE_CATEGORIES.includes(resolvedCategory)) {
      return res.status(400).json({ error: 'Invalid course category' });
    }

    const course = new Course({
      title,
      description,
      thumbnail: thumbnail || 'https://images.unsplash.com/photo-1758612214917-81d7956c09de',
      category: resolvedCategory,
      instructor_id: req.user.user_id,
      instructor_name: req.user.name,
      status: req.user.role === 'ADMIN' ? 'APPROVED' : 'PENDING'
    });

    await course.save();

    const { _id, ...savedCourse } = course.toObject();
    return res.status(201).json(savedCourse);
  } catch (error) {
    return next(error);
  }
});

router.patch('/:course_id/status', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const { status } = req.body;

    if (!['APPROVED', 'REJECTED', 'PENDING'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const course = await Course.findOne({ course_id: req.params.course_id });

    if (!course) {
      return res.status(404).json({ error: 'Course not found' });
    }

    course.status = status;
    course.updated_at = new Date();
    await course.save();

    const { _id, ...updatedCourse } = course.toObject();
    return res.status(200).json(updatedCourse);
  } catch (error) {
    return next(error);
  }
});

router.delete('/:course_id', verifyToken, checkPermission('TEACHER', 'ADMIN'), async (req, res, next) => {
  try {
    const course = await Course.findOne({ course_id: req.params.course_id }, { _id: 0, course_id: 1, instructor_id: 1, status: 1 });

    if (!course) {
      return res.status(404).json({ error: 'Course not found' });
    }

    if (course.instructor_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized to delete this course' });
    }

    const { removed_content } = await deleteCourseCascade(req.params.course_id);
    return res.status(200).json({ message: 'Course deleted successfully', removed_content });
  } catch (error) {
    return next(error);
  }
});

export default router;

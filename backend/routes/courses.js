import express from 'express';
import Course, { COURSE_CATEGORIES } from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  courseListQuerySchema,
  courseIdParamsSchema,
  createCourseBodySchema,
  updateCourseBodySchema
} from '../schemas/validation.js';
import { assertTeachesSubject, getEnrolledCourseIds } from '../services/accessService.js';
import { cached, invalidateTags } from '../utils/cache.js';
import { deleteCourseCascade } from '../utils/cascadeDelete.js';
import {
  parsePagination,
  applyPaginationHeaders,
  slicePaginatedDocs
} from '../utils/pagination.js';

const router = express.Router();

router.get('/categories', verifyToken, (req, res) => {
  return res.status(200).json(COURSE_CATEGORIES);
});

router.get('/', verifyToken, validate({ query: courseListQuerySchema }), async (req, res, next) => {
  try {
    const { status, mine } = req.query;
    const query = {};

    // A teacher's list is always their own courses.
    if (mine === 'true' || req.user.role === 'TEACHER') {
      query.instructor_id = req.user.user_id;
    } else if (req.user.role === 'ADMIN') {
      if (status) query.status = status;
    } else {
      query.status = 'APPROVED';
    }

    const { page, limit, skip } = parsePagination(req.query);

    const loadPage = () => Course.find(query, { _id: 0, __v: 0 })
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit + 1)
      .lean();

    // The approved catalogue is the same for everyone, so it is shared through the
    // cache. Personal lists (mine / admin filters) always read the database.
    const isCatalogue = query.status === 'APPROVED' && !query.instructor_id;
    const [docs, enrolled] = await Promise.all([
      isCatalogue
        ? cached(`courses:approved:${page}:${limit}`, { ttlMs: 30_000, tags: ['course-list'] }, loadPage)
        : loadPage(),
      req.user.role === 'STUDENT' ? getEnrolledCourseIds(req.user.user_id) : null
    ]);

    const { items, hasMore } = slicePaginatedDocs(docs, limit);
    applyPaginationHeaders(res, { page, limit, hasMore });
    return res.status(200).json(enrolled ? items.map((c) => ({ ...c, is_enrolled: enrolled.has(c.course_id) })) : items);
  } catch (error) {
    return next(error);
  }
});

router.get(
  '/enrolled/mine',
  verifyToken,
  checkPermission('STUDENT'),
  async (req, res, next) => {
    try {
      const ids = [...(await getEnrolledCourseIds(req.user.user_id))];
      const courses = await Course.find({ course_id: { $in: ids }, status: 'APPROVED' }, { _id: 0, __v: 0 })
        .sort({ created_at: -1 }).lean();
      return res.status(200).json(courses.map((c) => ({ ...c, is_enrolled: true })));
    } catch (error) {
      return next(error);
    }
  }
);

router.post(
  '/:course_id/enroll',
  verifyToken,
  checkPermission('STUDENT'),
  async (req, res, next) => {
    try {
      const course = await Course.findOne({ course_id: req.params.course_id }, { _id: 0, course_id: 1, status: 1 }).lean();
      if (!course) return res.status(404).json({ error: 'Course not found' });
      if (course.status !== 'APPROVED') {
        return res.status(403).json({ error: 'Only approved courses are open for enrollment' });
      }

      // The unique (course_id, user_id) index decides, not a prior read, so a
      // double click cannot enroll twice or count twice.
      try {
        await Enrollment.create({ course_id: course.course_id, user_id: req.user.user_id });
      } catch (err) {
        if (err.code !== 11000) throw err;
        return res.status(200).json({ message: 'Already enrolled', enrolled: true });
      }
      const updated = await Course.findOneAndUpdate(
        { course_id: course.course_id },
        { $inc: { enrolled_students: 1 } },
        { returnDocument: 'after', projection: { _id: 0, enrolled_students: 1 } }
      ).lean();
      invalidateTags(`enrolled:${req.user.user_id}`, 'course-list');

      return res.status(201).json({ message: 'Enrolled successfully', enrolled: true, enrolled_students: updated.enrolled_students });
    } catch (error) {
      return next(error);
    }
  }
);

router.patch(
  '/:course_id',
  verifyToken,
  checkPermission('TEACHER', 'ADMIN'),
  validate({
    params: courseIdParamsSchema,
    body: updateCourseBodySchema
  }),
  async (req, res, next) => {
    try {
      const course = await Course.findOne({
        course_id: req.params.course_id
      });

      if (!course) {
        return res.status(404).json({ error: 'Course not found' });
      }

      if (
        course.instructor_id !== req.user.user_id &&
        req.user.role !== 'ADMIN'
      ) {
        return res.status(403).json({
          error: 'Not authorized to edit this course'
        });
      }

      const { title, description, category, thumbnail } = req.body;

      if (title !== undefined && title.trim()) {
        course.title = title.trim();
      }

      if (description !== undefined && description.trim()) {
        course.description = description.trim();
      }

      if (category !== undefined && category.trim()) {
        const cleanCategory = category.trim();

        if (!COURSE_CATEGORIES.includes(cleanCategory)) {
          return res.status(400).json({
            error: 'Invalid course category'
          });
        }
        if (cleanCategory !== course.category) assertTeachesSubject(cleanCategory, req.user);

        course.category = cleanCategory;
      }

      if (thumbnail !== undefined) {
        course.thumbnail = thumbnail;
      }

      course.updated_at = new Date();
      await course.save();
      invalidateTags('courses', 'course-list');

      const { _id, ...updated } = course.toObject();

      return res.status(200).json(updated);
    } catch (error) {
      return next(error);
    }
  }
);

router.get(
  '/:course_id',
  verifyToken,
  async (req, res, next) => {
    try {
      const course = await Course.findOne(
        { course_id: req.params.course_id },
        { _id: 0, __v: 0 }
      ).lean();

      if (!course) {
        return res.status(404).json({
          error: 'Course not found'
        });
      }

      if (
        (course.status !== 'APPROVED' || req.user.role === 'TEACHER') &&
        req.user.role !== 'ADMIN' &&
        course.instructor_id !== req.user.user_id
      ) {
        return res.status(403).json({
          error: 'Course not available'
        });
      }

      return res.status(200).json(course);
    } catch (error) {
      return next(error);
    }
  }
);

router.post(
  '/',
  verifyToken,
  checkPermission('TEACHER', 'ADMIN'),
  validate({ body: createCourseBodySchema }),
  async (req, res, next) => {
    try {
      const { title, description, thumbnail, category } = req.body;

      if (!title || !description) {
        return res.status(400).json({
          error: 'Title and description are required'
        });
      }

      const resolvedCategory = category
        ? String(category).trim()
        : 'General';

      if (!COURSE_CATEGORIES.includes(resolvedCategory)) {
        return res.status(400).json({
          error: 'Invalid course category'
        });
      }

      assertTeachesSubject(resolvedCategory, req.user);

      const course = new Course({
        title,
        description,
        thumbnail:
          thumbnail ||
          'https://images.unsplash.com/photo-1758612214917-81d7956c09de',
        category: resolvedCategory,
        instructor_id: req.user.user_id,
        instructor_name: req.user.name,
        status: req.user.role === 'ADMIN' ? 'APPROVED' : 'PENDING'
      });

      await course.save();
      invalidateTags('courses', 'course-list');

      const { _id, ...savedCourse } = course.toObject();

      return res.status(201).json(savedCourse);
    } catch (error) {
      return next(error);
    }
  }
);

router.patch(
  '/:course_id/status',
  verifyToken,
  checkPermission('ADMIN'),
  async (req, res, next) => {
    try {
      const { status } = req.body;

      if (!['APPROVED', 'REJECTED', 'PENDING'].includes(status)) {
        return res.status(400).json({
          error: 'Invalid status'
        });
      }

      const course = await Course.findOne({
        course_id: req.params.course_id
      });

      if (!course) {
        return res.status(404).json({
          error: 'Course not found'
        });
      }

      course.status = status;
      course.updated_at = new Date();
      await course.save();
      invalidateTags('courses', 'course-list');

      const { _id, ...updatedCourse } = course.toObject();

      return res.status(200).json(updatedCourse);
    } catch (error) {
      return next(error);
    }
  }
);

router.delete(
  '/:course_id',
  verifyToken,
  checkPermission('TEACHER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const course = await Course.findOne(
        { course_id: req.params.course_id },
        {
          _id: 0,
          course_id: 1,
          instructor_id: 1,
          status: 1
        }
      );

      if (!course) {
        return res.status(404).json({
          error: 'Course not found'
        });
      }

      if (
        course.instructor_id !== req.user.user_id &&
        req.user.role !== 'ADMIN'
      ) {
        return res.status(403).json({
          error: 'Not authorized to delete this course'
        });
      }

      const { removed_content } = await deleteCourseCascade(
        req.params.course_id
      );

      return res.status(200).json({
        message: 'Course deleted successfully',
        removed_content
      });
    } catch (error) {
      return next(error);
    }
  }
);

export default router;

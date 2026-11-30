import { z } from 'zod';
import { COURSE_CATEGORIES } from '../models/Course.js';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
});

export const courseIdParamsSchema = z.object({
  course_id: z.string().trim().min(1, 'course_id is required').max(100)
});

export const createCourseBodySchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: z.string().trim().min(1, 'Description is required').max(5000),
  category: z.enum(COURSE_CATEGORIES).optional(),
  thumbnail: z.string().trim().max(1000).optional().or(z.literal(''))
}).strict();

export const updateCourseBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().min(1).max(5000).optional(),
  category: z.enum(COURSE_CATEGORIES).optional(),
  thumbnail: z.string().trim().max(1000).optional().or(z.literal(''))
}).strict().refine(
  (data) => Object.keys(data).length > 0,
  { message: 'At least one field must be provided to update' }
);

export const createNoteBodySchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  content: z.string().max(50000).optional(),
  course_id: z.string().trim().max(100).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  is_public: z.boolean().optional()
}).strict();

export const createPollBodySchema = z.object({
  question: z.string().trim().min(1, 'Question is required').max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2, 'At least 2 options are required').max(20),
  course_id: z.string().trim().max(100).nullable().optional(),
  duration_minutes: z.coerce.number().int().min(1).max(10080).nullable().optional()
}).strict();

export const createLiveSessionBodySchema = z.object({
  title: z.string().trim().min(1, 'Session title is required').max(200),
  description: z.string().max(2000).optional(),
  course_id: z.string().trim().max(100).nullable().optional(),
  scheduled_for: z.string().datetime({ offset: true }).nullable().optional(),
  room_type: z.enum(['CLASSROOM', 'STUDY_ROOM']).optional()
}).strict();

export const loginBodySchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(254),
  password: z.string().min(1, 'Password is required').max(128)
}).strict();

// Strip unknown fields (including any client-supplied `role`) so public
// registration always assigns STUDENT server-side.
export const registerBodySchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters long').max(128),
  name: z.string().trim().min(1, 'Name is required').max(100)
}).strip();

export const updateProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  picture: z.string().trim().max(1000).optional().or(z.literal('')),
  bio: z.string().max(500).optional(),
  institution: z.string().max(150).optional(),
  subject_specialty: z.string().max(150).optional(),
  preferences: z.object({
    email_notifications: z.boolean().optional(),
    study_reminders: z.boolean().optional()
  }).optional()
}).strip();

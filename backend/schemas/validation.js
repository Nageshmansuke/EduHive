import { z } from 'zod';
import { COURSE_CATEGORIES } from '../models/Course.js';

// validate() replaces req.query with the parsed result, and z.object() drops keys
// it does not know. Every filter a route reads must therefore be declared here.
const pagination = {
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
};
const id = z.string().trim().min(1).max(128);
const flag = z.enum(['true', 'false']);

export const paginationQuerySchema = z.object(pagination);
export const courseListQuerySchema = z.object({
  ...pagination, status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(), mine: flag.optional()
});
export const noteListQuerySchema = z.object({
  ...pagination, course_id: id.optional(), group_id: id.optional(), user_id: id.optional(), public_only: flag.optional()
});
export const pollListQuerySchema = z.object({
  ...pagination, course_id: id.optional(), is_active: flag.optional(), poll_type: z.enum(['TEACHER', 'STUDENT']).optional()
});
export const liveSessionQuerySchema = z.object({
  room_type: z.enum(['CLASSROOM', 'STUDY_ROOM']).optional(),
  status: z.enum(['SCHEDULED', 'ACTIVE', 'ENDED']).optional()
});

export const chatHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().regex(/^[a-f0-9]{24}$/, 'Invalid message id').optional(),
  after: z.string().datetime({ offset: true }).optional()
});
export const sendChatBodySchema = z.object({
  session_id: id,
  message: z.string().trim().min(1, 'Message is required').max(1000),
  client_message_id: z.string().regex(/^[\w-]{8,64}$/, 'Invalid client message id').optional()
});

const SUMMARY_MODES = ['detailed', 'short_notes', 'quick_revision', 'important_questions', 'topic_breakdown'];
const summaryOptions = {
  mode: z.enum(SUMMARY_MODES).default('quick_revision'),
  max_length: z.coerce.number().int().min(50).max(3000).optional()
};
export const aiChatBodySchema = z.object({
  message: z.string().trim().min(1, 'Valid message is required').max(4000),
  session_id: id.optional(),
  subject: z.string().trim().max(60).optional()
});
export const aiSummarizeBodySchema = z.object({ text: z.string().trim().min(1, 'Text is required').max(50000), ...summaryOptions });
export const aiPdfFieldsSchema = z.object(summaryOptions);
export const aiQuizBodySchema = z.object({
  topic: z.string().trim().min(1, 'Topic is required').max(300),
  num_questions: z.coerce.number().int().min(1).max(25).default(10),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('medium')
});
export const saveSummaryBodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  source_name: z.string().trim().max(200).default('Text Input'),
  mode: z.enum(SUMMARY_MODES).default('quick_revision'),
  summary: z.string().min(1).max(100000),
  page_count: z.number().int().nonnegative().nullish(),
  original_length: z.number().int().nonnegative().nullish()
});

export const updateNoteBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  content: z.string().max(50000).optional(),
  tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  is_public: z.boolean().optional(),
  // The version the editor loaded. If someone saved since, the update gets a 409.
  expected_version: z.number().int().min(0).optional()
});
export const shareNoteBodySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  shared_with: id.optional(),
  permission_level: z.enum(['VIEW', 'EDIT', 'COMMENT']).default('VIEW')
}).refine((d) => d.email || d.shared_with, { message: 'Provide the email of the person to share with' });

export const createWhiteboardBodySchema = z.object({
  group_id: id.nullable().optional(),
  name: z.string().trim().min(1).max(200).default('Untitled Whiteboard'),
  course_id: id.nullable().optional()
});
export const trackContentBodySchema = z.object({ content_id: id, time_spent: z.coerce.number().min(0).max(600).default(0) /* minutes */ });
export const trackQuizBodySchema = z.object({
  quiz_id: id, score: z.number().min(0), total_questions: z.number().int().min(1).max(500)
}).refine((d) => d.score <= d.total_questions, { message: 'Score must be between 0 and total_questions' });

export const courseIdParamsSchema = z.object({
  course_id: z.string().trim().min(1, 'course_id is required').max(100)
});

const imageUrl = z.string().trim().max(1000).regex(/^(https?:\/\/|\/uploads\/avatars\/)/i, 'Must be an http(s) URL');

export const createCourseBodySchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  description: z.string().trim().min(1, 'Description is required').max(5000),
  category: z.enum(COURSE_CATEGORIES).optional(),
  thumbnail: imageUrl.optional().or(z.literal(''))
}).strict();

export const updateCourseBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().min(1).max(5000).optional(),
  category: z.enum(COURSE_CATEGORIES).optional(),
  thumbnail: imageUrl.optional().or(z.literal(''))
}).strict().refine(
  (data) => Object.keys(data).length > 0,
  { message: 'At least one field must be provided to update' }
);

export const createNoteBodySchema = z.object({
  group_id: id.nullable().optional(),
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
  group_id: id.nullable().optional(),
  title: z.string().trim().min(1, 'Session title is required').max(200),
  description: z.string().max(2000).optional(),
  course_id: z.string().trim().max(100).nullable().optional(),
  scheduled_for: z.string().datetime({ offset: true }).nullable().optional(),
  room_type: z.enum(['CLASSROOM', 'STUDY_ROOM']).optional()
}).strict();

const role = z.enum(['STUDENT', 'TEACHER', 'ADMIN']);
export const subjectsSchema = z.array(z.enum(COURSE_CATEGORIES)).max(COURSE_CATEGORIES.length).transform((s) => [...new Set(s)]);

export const fileLinkBodySchema = z.object({ path: z.string().max(500).startsWith('/uploads/') });

export const createGroupBodySchema = z.object({
  name: z.string().trim().min(1, 'Group name is required').max(80),
  description: z.string().trim().max(500).default(''),
  subject: z.enum(COURSE_CATEGORIES).default('General')
});
export const joinGroupBodySchema = z.object({
  invite_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/, 'An invite code has 8 letters and numbers')
});
export const changeRoleBodySchema = z.object({ role, subjects: subjectsSchema.optional() });
export const teacherDecisionBodySchema = z.object({ decision: z.enum(['APPROVED', 'REJECTED']) });
export const setSubjectsBodySchema = z.object({ subjects: subjectsSchema });

export const loginBodySchema = z.object({
  // The tab chosen on the sign-in form. It never grants anything, it only catches mistakes.
  role: role.optional(),
  email: z.string().trim().email('Please enter a valid email address').max(254),
  password: z.string().min(1, 'Password is required').max(128)
}).strict();

// `role` is a request, not a grant: see routes/auth.js.
export const registerBodySchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(254),
  // bcrypt reads only the first 72 bytes.
  password: z.string().min(8, 'Password must be at least 8 characters long').max(72),
  name: z.string().trim().min(1, 'Name is required').max(100),
  role: role.default('STUDENT'),
  subjects: subjectsSchema.default([]),
  admin_code: z.string().max(200).optional()
}).strip().refine((d) => d.role !== 'TEACHER' || d.subjects.length > 0, { message: 'Choose at least one subject you teach' });

export const updateProfileBodySchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  picture: imageUrl.optional().or(z.literal('')),
  bio: z.string().max(500).optional(),
  institution: z.string().max(150).optional(),
  subject_specialty: z.string().max(150).optional(),
  preferences: z.object({
    email_notifications: z.boolean().optional(),
    study_reminders: z.boolean().optional()
  }).optional()
}).strip();

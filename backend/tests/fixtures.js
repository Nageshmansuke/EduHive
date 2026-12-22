import bcrypt from 'bcrypt';
import User from '../models/User.js';
import Course from '../models/Course.js';
import Content from '../models/Content.js';
import Enrollment from '../models/Enrollment.js';
import LiveSession from '../models/LiveSession.js';
import { call } from './helpers.js';

export const PASSWORD = 'Password1!';

/** Two teachers, three students (s3 is not enrolled), one admin, two courses, one classroom. */
export const seedFixtures = async () => {
  const password = await bcrypt.hash(PASSWORD, 4);
  const people = [['admin', 'ADMIN'], ['t1', 'TEACHER'], ['t2', 'TEACHER'], ['s1', 'STUDENT'], ['s2', 'STUDENT'], ['s3', 'STUDENT']];
  await User.collection.insertMany(people.map(([id, role]) => ({
    user_id: id, email: `${id}@test.dev`, name: id.toUpperCase(), role, password, points: 0,
    tier: role === 'STUDENT' ? 'BRONZE' : null, is_blocked: false, created_at: new Date()
  })));
  const course = (course_id, instructor_id, status) => ({ course_id, title: course_id, description: 'd', instructor_id, status, category: 'General' });
  await Course.create([course('c1', 't1', 'APPROVED'), course('c2', 't1', 'PENDING'), course('c3', 't2', 'APPROVED')]);
  await Enrollment.create([{ course_id: 'c1', user_id: 's1' }, { course_id: 'c1', user_id: 's2' }]);
  await Content.create({ content_id: 'lesson1', course_id: 'c1', title: 'L1', type: 'PDF', file_path: 'x', status: 'APPROVED', uploaded_by: 't1' });
  const live = (session_id, extra) => ({ session_id, title: session_id, room_type: 'CLASSROOM', host_id: 't1', host_role: 'TEACHER', ...extra });
  await LiveSession.create([live('open_room', { course_id: null }), live('course_room', { course_id: 'c1', status: 'SCHEDULED' })]);
};

export const loginAll = async (base) => {
  const out = {};
  for (const id of ['admin', 't1', 't2', 's1', 's2', 's3']) {
    const r = await call(base, 'POST', '/api/auth/login', { body: { email: `${id}@test.dev`, password: PASSWORD } });
    if (r.status !== 200) throw new Error(`login ${id}: ${r.status} ${r.text}`);
    out[id] = r.body.token;
  }
  return out;
};

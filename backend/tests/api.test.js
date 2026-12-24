import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import UserSession from '../models/UserSession.js';
import User from '../models/User.js';
import LiveSession from '../models/LiveSession.js';
import StudyGroup from '../models/StudyGroup.js';
import Enrollment from '../models/Enrollment.js';
import Course from '../models/Course.js';
import SessionChat from '../models/SessionChat.js';
import Poll from '../models/Poll.js';
import { startServer, freshDb, closeDb, call, openSocket, next, join, wait } from './helpers.js';
import { seedFixtures, loginAll, PASSWORD } from './fixtures.js';

const ADMIN_CODE = 'test-admin-code-0123456789';
let srv; let T;
const api = (method, url, who, body, headers) => call(srv.base, method, url, { token: who && T[who], body, headers });
const file = (bytes, name, type) => { const f = new FormData(); f.append('file', new Blob([bytes], { type }), name); return f; };

before(async () => {
  await freshDb();
  srv = await startServer(8191, { ADMIN_SIGNUP_CODE: ADMIN_CODE, RATE_LIMIT_GROUP_JOIN_MAX: '100' });
  await seedFixtures();
  T = await loginAll(srv.base);
});
after(async () => { await srv.stop(); await closeDb(); });

// ---- Auth -------------------------------------------------------------------

test('session tokens are stored only as hashes', async () => {
  assert.equal(await UserSession.countDocuments({ session_token: T.s1 }), 0);
  assert.equal(await UserSession.countDocuments({ session_token: crypto.createHash('sha256').update(T.s1).digest('hex') }), 1);
});

const register = (email, extra) => api('POST', '/api/auth/register', null, { email, password: PASSWORD, name: 'New', ...extra });
const login = (email, role) => api('POST', '/api/auth/login', null, { email, password: PASSWORD, ...(role ? { role } : {}) });

test('nobody becomes an admin without the secret code', async () => {
  for (const extra of [{}, { admin_code: '' }, { admin_code: 'wrong' }, { admin_code: ADMIN_CODE.toUpperCase() }]) {
    assert.equal((await register('evil@test.dev', { role: 'ADMIN', ...extra })).status, 403);
  }
  assert.equal(await User.countDocuments({ email: 'evil@test.dev' }), 0);
  const ok = await register('boss@test.dev', { role: 'ADMIN', admin_code: ADMIN_CODE });
  assert.equal(ok.body.user.role, 'ADMIN');
  assert.equal((await login('boss@test.dev', 'ADMIN')).status, 200);
});

test('a teacher account has no teacher rights until an admin approves it', async () => {
  assert.equal((await register('mia@test.dev', { role: 'TEACHER' })).status, 400, 'a subject is required');
  const mia = (await register('mia@test.dev', { role: 'TEACHER', subjects: ['Mathematics'] })).body;
  assert.equal(mia.user.role, 'STUDENT');
  assert.equal(mia.user.teacher_request, 'PENDING');
  const create = (token, category) => call(srv.base, 'POST', '/api/courses', { token, body: { title: 'T', description: 'd', category } });
  assert.equal((await create(mia.token, 'Mathematics')).status, 403);
  assert.match((await login('mia@test.dev', 'TEACHER')).body.error, /waiting for admin approval/);

  assert.equal((await api('GET', '/api/admin/teacher-requests', 't1')).status, 403);
  assert.equal((await api('GET', '/api/admin/teacher-requests', 'admin')).body.some((u) => u.user_id === mia.user.user_id), true);
  const decide = () => api('PATCH', `/api/admin/teacher-requests/${mia.user.user_id}`, 'admin', { decision: 'APPROVED' });
  assert.deepEqual((await Promise.all([decide(), decide()])).map((r) => r.status).sort(), [200, 404]);
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { token: mia.token })).status, 401, 'old session is gone');

  const { token } = (await login('mia@test.dev', 'TEACHER')).body;
  assert.equal((await create(token, 'Mathematics')).status, 201);
  assert.equal((await create(token, 'Design')).status, 403, 'not a subject she teaches');
  await api('PATCH', `/api/admin/users/${mia.user.user_id}/subjects`, 'admin', { subjects: ['Mathematics', 'Design'] });
  assert.equal((await create(token, 'Design')).status, 201);
});

test('a rejected teacher request leaves a normal student account', async () => {
  const { user, token } = (await register('rex@test.dev', { role: 'TEACHER', subjects: ['Science'] })).body;
  assert.equal((await api('PATCH', `/api/admin/teacher-requests/${user.user_id}`, 'admin', { decision: 'REJECTED' })).status, 200);
  const me = (await call(srv.base, 'GET', '/api/auth/me', { token })).body;
  assert.deepEqual([me.role, me.teacher_request], ['STUDENT', 'REJECTED']);
});

test('signing in under the wrong role is explained, and creates no session', async () => {
  const before = await UserSession.countDocuments({ user_id: 's2' });
  const r = await login('s2@test.dev', 'ADMIN');
  assert.equal(r.status, 403);
  assert.match(r.body.error, /student account/);
  assert.equal(await UserSession.countDocuments({ user_id: 's2' }), before);
  assert.equal((await api('POST', '/api/auth/login', null, { email: 's2@test.dev', password: 'wrong-pass', role: 'ADMIN' })).status, 401);
});

test('forged, missing and object-shaped credentials are rejected', async () => {
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { token: 'a.b.c' })).status, 401);
  assert.equal((await call(srv.base, 'GET', '/api/auth/me')).status, 401);
  assert.equal((await api('POST', '/api/auth/login', null, { email: { $ne: null }, password: { $ne: null } })).status, 400);
});

test('logout revokes the token and drops its socket', async () => {
  const t = (await api('POST', '/api/auth/login', null, { email: 's3@test.dev', password: PASSWORD })).body.token;
  const s = await openSocket(srv.base, t);
  await call(srv.base, 'POST', '/api/auth/logout', { token: t });
  await wait(200);
  assert.equal(s.connected, false);
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { token: t })).status, 401);
});

test('changing the password signs out other devices but not this one', async () => {
  const login = async (password) => (await api('POST', '/api/auth/login', null, { email: 's3@test.dev', password })).body.token;
  const [here, there] = [await login(PASSWORD), await login(PASSWORD)];
  await call(srv.base, 'GET', '/api/auth/me', { token: there }); // make sure it is cached
  const r = await call(srv.base, 'POST', '/api/users/change-password', { token: here, body: { current_password: PASSWORD, new_password: 'NewPassword1!' } });
  assert.equal(r.status, 200);
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { token: here })).status, 200);
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { token: there })).status, 401);
  await call(srv.base, 'POST', '/api/users/change-password', { token: here, body: { current_password: 'NewPassword1!', new_password: PASSWORD } });
  T.s3 = here;
});

test('cookie sessions need the CSRF header for writes', async () => {
  const cookie = `session_token=${T.s1}; csrf_token=abc`;
  const body = { title: 'x' };
  assert.equal((await call(srv.base, 'POST', '/api/notes', { body, headers: { cookie } })).status, 403);
  assert.equal((await call(srv.base, 'POST', '/api/notes', { body, headers: { cookie, 'x-csrf-token': 'abc' } })).status, 201);
});

test('the site gets its CSRF token from /me, because it cannot read another domain\'s cookie', async () => {
  const cookie = `session_token=${T.s1}; csrf_token=abc`;
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { headers: { cookie } })).body.csrf_token, 'abc');
  const fresh = (await call(srv.base, 'GET', '/api/auth/me', { headers: { cookie: `session_token=${T.s1}` } })).body.csrf_token;
  assert.match(fresh, /^[0-9a-f]{64}$/);
  // Another website may not read it.
  const res = await fetch(`${srv.base}/api/auth/me`, { headers: { cookie, origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('a plain HTML form on another website cannot sign anyone in', async () => {
  const res = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `email=s1@test.dev&password=${encodeURIComponent(PASSWORD)}`
  });
  assert.equal(res.status, 400);
});

test('the public demo password does not work in production', async () => {
  const body = { email: 'Priya.Admin@eduhive.dev', password: 'Demo@12345' };
  await User.create({ email: 'priya.admin@eduhive.dev', name: 'P', password: 'Demo@12345', role: 'ADMIN' });
  assert.equal((await api('POST', '/api/auth/login', null, body)).status, 403);
});

test('login limits: real visitor address on Render, and per account from anywhere', async () => {
  const render = await startServer(8196, { RENDER: 'true', RATE_LIMIT_AUTH_EMAIL_MAX: '6', RATE_LIMIT_AUTH_MAX: '3' });
  try {
    const attempt = (email, ip, xff = '10.0.0.1') => call(render.base, 'POST', '/api/auth/login', {
      body: { email, password: 'wrong-password' }, headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': xff }
    }).then((r) => r.status);
    // One visitor behind changing proxies is still one visitor.
    assert.deepEqual([await attempt('a@x.dev', '1.1.1.1', '10.0.0.1'), await attempt('a@x.dev', '1.1.1.1', '10.0.0.2'), await attempt('a@x.dev', '1.1.1.1', '10.0.0.3')], [401, 401, 401]);
    assert.equal(await attempt('a@x.dev', '1.1.1.1', '10.0.0.4'), 429);
    assert.equal(await attempt('a@x.dev', '2.2.2.2'), 401, 'someone else is not affected');
    // Guessing one account from many addresses stops too.
    const many = [];
    for (let i = 0; i < 8; i += 1) many.push(await attempt('b@x.dev', `3.3.3.${i}`));
    assert.deepEqual(many, [401, 401, 401, 401, 401, 401, 429, 429]);
  } finally {
    await render.stop();
  }
});

test('file links open one file, for people with access, and are not a login', async () => {
  const form = file('# secret lesson', 'l.md', 'text/markdown');
  Object.entries({ course_id: 'c1', title: 'Linked', type: 'MARKDOWN' }).forEach(([k, v]) => form.append(k, v));
  const lesson = (await api('POST', '/api/content', 't1', form)).body;
  await api('PATCH', `/api/content/${lesson.content_id}/status`, 'admin', { status: 'APPROVED' });
  const link = (who) => api('POST', '/api/files/link', who, { path: lesson.file_url });
  assert.equal((await link('t2')).status, 403);
  assert.equal((await link('s3')).status, 403, 'not enrolled');
  const { url } = (await link('s1')).body;
  const open = await fetch(srv.base + url);
  assert.equal(open.status, 200);
  assert.equal(await open.text(), '# secret lesson');
  const token = url.split('access=')[1];
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { token })).status, 401, 'cannot sign in with it');
  assert.equal((await fetch(`${srv.base}/uploads/markdown/other.md?access=${token}`)).status, 401);
  assert.equal((await fetch(`${srv.base}${lesson.file_url}?access=${T.s1}`)).status, 401, 'a session token is not a file link');
  assert.equal((await fetch(srv.base + lesson.file_url)).status, 401);
});

test('blocking a user takes effect immediately', async () => {
  await api('POST', '/api/auth/register', null, { email: 'b@test.dev', password: PASSWORD, name: 'B' });
  const r = await api('POST', '/api/auth/login', null, { email: 'b@test.dev', password: PASSWORD });
  const s = await openSocket(srv.base, r.body.token);
  await api('PATCH', `/api/admin/users/${r.body.user.user_id}/block`, 'admin', { is_blocked: true, reason: 'test' });
  await wait(200);
  assert.equal(s.connected, false);
  assert.equal((await call(srv.base, 'GET', '/api/auth/me', { token: r.body.token })).status, 401);
});

// ---- Courses ----------------------------------------------------------------

test('course filters work: mine and status', async () => {
  const mine = await api('GET', '/api/courses?mine=true', 't1');
  assert.deepEqual(mine.body.map((c) => c.course_id).sort(), ['c1', 'c2']);
  const pending = await api('GET', '/api/courses?status=PENDING', 'admin');
  assert.ok(pending.body.some((c) => c.course_id === 'c2') && pending.body.every((c) => c.status === 'PENDING'));
  assert.equal((await api('GET', '/api/courses?status[$ne]=x', 'admin')).status, 400);
});

test('an unapproved course is hidden from students and other teachers', async () => {
  assert.equal((await api('GET', '/api/courses/c2', 's1')).status, 403);
  assert.equal((await api('GET', '/api/courses/c2', 't2')).status, 403);
  assert.equal((await api('GET', '/api/courses/c2', 't1')).status, 200);
});

test('ten simultaneous enroll clicks create one enrollment and count once', async () => {
  const rs = await Promise.all(Array.from({ length: 10 }, () => api('POST', '/api/courses/c3/enroll', 's1')));
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
  assert.equal(await Enrollment.countDocuments({ course_id: 'c3', user_id: 's1' }), 1);
  assert.equal((await Course.findOne({ course_id: 'c3' })).enrolled_students, 1);
});

test('the cached catalogue shows a newly approved course at once', async () => {
  await api('GET', '/api/courses', 's1');
  await api('PATCH', '/api/courses/c2/status', 'admin', { status: 'APPROVED' });
  assert.ok((await api('GET', '/api/courses', 's1')).body.some((c) => c.course_id === 'c2'));
});

test('a teacher\'s lesson reaches students only after an admin approves it', async () => {
  const form = file('# lesson', 'l.md', 'text/markdown');
  Object.entries({ course_id: 'c1', title: 'New lesson', type: 'MARKDOWN' }).forEach(([k, v]) => form.append(k, v));
  const { content_id } = (await api('POST', '/api/content', 't1', form)).body;
  const visible = async () => (await api('GET', '/api/content/c1', 's1')).body.some((c) => c.content_id === content_id);
  assert.equal(await visible(), false);
  assert.equal((await api('GET', '/api/content/pending', 't1')).status, 403);
  const queue = (await api('GET', '/api/content/pending', 'admin')).body;
  assert.equal(queue.find((c) => c.content_id === content_id).course_title, 'c1');
  assert.equal((await api('PATCH', `/api/content/${content_id}/status`, 'admin', { status: 'APPROVED' })).status, 200);
  assert.equal(await visible(), true);
});

// ---- Points -----------------------------------------------------------------

test('points cannot be invented by the client', async () => {
  assert.equal((await api('POST', '/api/progress/track/content', 's2', { content_id: 'made-up' })).status, 404);
  assert.equal((await api('POST', '/api/progress/track/content', 's3', { content_id: 'lesson1' })).status, 403);
  await api('POST', '/api/progress/track/quiz', 's2', { quiz_id: 'fake', score: 10, total_questions: 10 });
  assert.equal((await api('GET', '/api/auth/me', 's2')).body.points, 0);
});

test('completing one lesson ten times at once pays exactly once', async () => {
  await Promise.all(Array.from({ length: 10 }, () => api('POST', '/api/progress/track/content', 's2', { content_id: 'lesson1' })));
  assert.equal((await api('GET', '/api/auth/me', 's2')).body.points, 10);
});

test('twenty simultaneous awards all count', async () => {
  const start = (await api('GET', '/api/auth/me', 's1')).body.points;
  await Promise.all(Array.from({ length: 20 }, () => api('POST', '/api/users/s1/add-points', 't1', { points: 1, reason: 'x' })));
  assert.equal((await api('GET', '/api/auth/me', 's1')).body.points, start + 20);
});

// ---- Polls ------------------------------------------------------------------

test('polls: one vote per student, live update, voter identities stay private', async () => {
  const poll = (await api('POST', '/api/polls', 't1', { question: 'Q', options: ['A', 'B'], course_id: 'c1' })).body;
  const watcher = await openSocket(srv.base, T.s1);
  assert.deepEqual((await watcher.emitWithAck('join_poll_rooms', { poll_ids: [poll.poll_id] })).joined, [poll.poll_id]);
  const update = next(watcher, 'poll_updated');

  const votes = await Promise.all(Array.from({ length: 5 }, () => api('POST', `/api/polls/${poll.poll_id}/vote`, 's2', { option_id: poll.options[0].option_id })));
  assert.equal(votes.filter((v) => v.status === 200).length, 1);
  assert.equal((await Poll.findOne({ poll_id: poll.poll_id })).options[0].votes, 1);

  const live = await update;
  assert.equal(live.options[0].votes, 1);
  assert.equal('voters' in live || 'my_vote' in live, false);
  const seen = (await api('GET', '/api/polls', 's2')).body.find((p) => p.poll_id === poll.poll_id);
  assert.equal(seen.my_vote, poll.options[0].option_id);
  assert.equal('voters' in seen, false);

  assert.equal((await api('GET', '/api/polls', 's3')).body.some((p) => p.poll_id === poll.poll_id), false, 'not enrolled');
  const outsider = await openSocket(srv.base, T.s3);
  assert.deepEqual((await outsider.emitWithAck('join_poll_rooms', { poll_ids: [poll.poll_id] })).joined, []);
  watcher.close(); outsider.close();
});

// ---- Notes ------------------------------------------------------------------

test('notes: sharing by email, edit rights and conflict detection', async () => {
  const note = (await api('POST', '/api/notes', 's1', { title: 'N', content: 'v1' })).body;
  const url = `/api/notes/${note.note_id}`;
  assert.equal((await api('GET', url, 's2')).status, 403);

  await api('POST', `${url}/share`, 's1', { email: 's2@test.dev', permission_level: 'VIEW' });
  assert.equal((await api('GET', url, 's2')).status, 200);
  assert.equal((await api('PATCH', url, 's2', { content: 'no' })).status, 403);
  await api('POST', `${url}/share`, 's1', { email: 's2@test.dev', permission_level: 'EDIT' });
  assert.equal((await api('PATCH', url, 's2', { is_public: true })).status, 403);

  const [a, b] = await Promise.all([
    api('PATCH', url, 's1', { content: 'from s1', expected_version: 1 }),
    api('PATCH', url, 's2', { content: 'from s2', expected_version: 1 })
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const loser = a.status === 409 ? a : b;
  assert.equal(loser.body.current.version, 2);
});

// ---- Uploads ----------------------------------------------------------------

test('a disguised HTML file is refused and nothing is stored as HTML', async () => {
  const avatar = (name, type) => { const f = new FormData(); f.append('avatar', new Blob(['<script>1</script>'], { type }), name); return f; };
  assert.equal((await api('POST', '/api/users/profile/avatar', 's1', avatar('x.html', 'image/png'))).status, 400);
  assert.equal((await api('POST', '/api/users/profile/avatar', 's1', avatar('x.png', 'image/png'))).status, 400);
  const pdf = file('<html>', 'x.pdf', 'application/pdf');
  pdf.append('title', 't');
  assert.equal((await api('POST', '/api/notes/upload', 's1', pdf)).status, 400);
});

test('uploaded files: private to allowed users, inert content type, ranges work', async () => {
  const form = file('# hello <script>alert(1)</script>', '../../../evil name.md', 'text/markdown');
  form.append('title', 'Upload');
  const note = (await api('POST', '/api/notes/upload', 's1', form)).body;
  assert.match(note.file_url, /^\/uploads\/markdown\/[0-9a-f-]{36}\.md$/);
  const own = await api('GET', note.file_url, 's1');
  assert.equal(own.status, 200);
  assert.match(own.headers.get('content-type'), /^text\/plain/);
  assert.match(own.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await api('GET', note.file_url, 's2')).status, 403);
  assert.equal((await call(srv.base, 'GET', note.file_url)).status, 401);
  assert.equal((await api('GET', note.file_url, 's1', undefined, { Range: 'bytes=0-3' })).status, 206);
  assert.equal((await api('GET', '/uploads/%2e%2e/app.js', 's1')).status >= 400, true);
  await api('DELETE', `/api/notes/${note.note_id}`, 's1');
  assert.equal((await api('GET', note.file_url, 's1')).status, 404);
});

// ---- Chat -------------------------------------------------------------------

test('chat: a retried send is stored once; history is newest-first paged', async () => {
  const body = { session_id: 'open_room', message: 'hi', client_message_id: crypto.randomUUID() };
  const rs = await Promise.all([1, 2, 3].map(() => api('POST', '/api/session-chat', 's1', body)));
  assert.equal(new Set(rs.map((r) => r.body.message_id)).size, 1);
  assert.equal(await SessionChat.countDocuments({ client_message_id: body.client_message_id }), 1);

  // 120 messages, several sharing the same millisecond.
  const t0 = Date.now() + 1000;
  await SessionChat.insertMany(Array.from({ length: 120 }, (_, i) => ({ session_id: 'open_room', user_id: 's1', user_name: 'S1', message: `m${i}`, created_at: new Date(t0 + Math.floor(i / 4)) })));
  let page = await api('GET', '/api/session-chat/open_room?limit=50', 's1');
  assert.equal(page.body.at(-1).message, 'm119');
  const all = [...page.body];
  while (page.headers.get('x-has-more') === 'true') {
    page = await api('GET', `/api/session-chat/open_room?limit=50&before=${page.body[0].message_id}`, 's1');
    all.unshift(...page.body);
  }
  assert.equal(all.length, 121);
  assert.equal(new Set(all.map((m) => m.message_id)).size, 121);
  const missed = await api('GET', `/api/session-chat/open_room?after=${all[118].created_at}`, 's1');
  assert.equal(missed.body.at(-1).message, 'm119');
});

test('chat: course rooms are closed to outsiders over REST and sockets', async () => {
  assert.equal((await api('GET', '/api/session-chat/course_room', 's3')).status, 403);
  assert.equal((await api('POST', '/api/session-chat', 's3', { session_id: 'course_room', message: 'x' })).status, 403);
  const s = await openSocket(srv.base, T.s3);
  assert.equal((await s.emitWithAck('join_chat_room', { session_id: 'course_room' })).ok, false);
  s.close();
});

// ---- Video ------------------------------------------------------------------

test('video: two simultaneous first joiners share one room', async () => {
  const id = (await api('POST', '/api/live-sessions', 't1', { title: 'race', course_id: 'c1' })).body.session_id;
  const [a, b] = await Promise.all([openSocket(srv.base, T.t1), openSocket(srv.base, T.admin)]);
  const [ja, jb] = await Promise.all([join(a, id), join(b, id)]);
  assert.equal(Math.max(ja.participants.length, jb.participants.length), 2);
  a.close(); b.close();
});

test('video: students cannot start or enter a classroom they should not', async () => {
  const [enrolled, outsider, teacher] = await Promise.all(['s1', 's3', 't1'].map((u) => openSocket(srv.base, T[u])));
  assert.equal((await join(enrolled, 'course_room')).ok, false, 'teacher not there yet');
  assert.equal((await join(teacher, 'course_room')).is_host, true);
  assert.equal((await join(enrolled, 'course_room')).ok, true);
  assert.equal((await join(outsider, 'course_room')).ok, false);

  // Signalling reaches room members only.
  const got = next(teacher, 'receive_offer');
  enrolled.emit('send_offer', { session_id: 'course_room', target_socket_id: teacher.id, offer: { sdp: 'x' } });
  assert.equal((await got).from_socket_id, enrolled.id);
  const leaked = next(outsider, 'receive_offer', 400);
  enrolled.emit('send_offer', { session_id: 'course_room', target_socket_id: outsider.id, offer: { sdp: 'x' } });
  assert.equal(await leaked, null);

  // A removed participant is out and cannot walk back in.
  const forced = next(enrolled, 'forced_leave');
  teacher.emit('remove_participant', { session_id: 'course_room', target_socket_id: enrolled.id });
  assert.equal((await forced).reason, 'removed_by_host');
  assert.equal((await join(enrolled, 'course_room')).ok, false);

  // Ending over REST reaches the room.
  const ended = next(teacher, 'meeting_ended');
  assert.equal((await api('PATCH', '/api/live-sessions/course_room/end', 't1')).status, 200);
  assert.ok(await ended);
  assert.equal((await join(teacher, 'course_room')).ok, false);
  [enrolled, outsider, teacher].forEach((s) => s.close());
});

test('video: once a class has started, a student can return before the teacher does', async () => {
  const id = (await api('POST', '/api/live-sessions', 't1', { title: 'restart', course_id: 'c1' })).body.session_id;
  const teacher = await openSocket(srv.base, T.t1);
  await join(teacher, id);
  await wait(100);
  teacher.close(); // the room state is now gone, as after a server restart
  await wait(200);
  const student = await openSocket(srv.base, T.s1);
  assert.equal((await join(student, id)).ok, true);
  student.close();
});

test('video: reconnecting replaces the old connection instead of duplicating it', async () => {
  const id = (await api('POST', '/api/live-sessions', 's1', { title: 'study' })).body.session_id;
  const a = await openSocket(srv.base, T.s1);
  await join(a, id);
  const b = await openSocket(srv.base, T.s1);
  const old = next(a, 'forced_leave');
  const j = await join(b, id);
  assert.equal(j.participants.length, 1);
  assert.equal((await old).reason, 'joined_elsewhere');
  a.close(); b.close();
});

test('video: the ninth participant is turned away (mesh limit)', async () => {
  const id = (await api('POST', '/api/live-sessions', 's1', { title: 'full' })).body.session_id;
  const store = [];
  for (let i = 0; i < 9; i += 1) {
    const r = await api('POST', '/api/auth/register', null, { email: `cap${i}@test.dev`, password: PASSWORD, name: `C${i}` });
    store.push(await openSocket(srv.base, r.body.token));
  }
  const host = await openSocket(srv.base, T.s1);
  await join(host, id);
  const results = [];
  for (const s of store.slice(0, 8)) results.push((await join(s, id)).ok);
  assert.deepEqual(results, [true, true, true, true, true, true, true, false]);
  [host, ...store].forEach((s) => s.close());
});

// ---- Teachers stay inside their own courses ----------------------------------

test('a teacher can only see and use their own courses', async () => {
  assert.deepEqual((await api('GET', '/api/courses', 't2')).body.map((c) => c.course_id), ['c3']);
  assert.equal((await api('GET', '/api/courses/c1', 't2')).status, 403);
  assert.equal((await api('GET', '/api/content/c1', 't2')).status, 403);
  const make = {
    '/api/live-sessions': { title: 'x' }, '/api/whiteboard': { name: 'x' }, '/api/polls': { question: 'x', options: ['a', 'b'] }
  };
  for (const [url, body] of Object.entries(make)) {
    assert.equal((await api('POST', url, 't2', body)).status, 400, `${url} needs a course`);
    assert.equal((await api('POST', url, 't2', { ...body, course_id: 'c1' })).status, 403, `${url} in someone else's course`);
    assert.equal((await api('POST', url, 't2', { ...body, course_id: 'c3' })).status, 201, `${url} in own course`);
  }
  assert.equal((await api('POST', '/api/notes', 't2', { title: 'n', course_id: 'c1' })).status, 403);
  assert.equal((await api('POST', '/api/notes', 't2', { title: 'n', course_id: 'c3' })).status, 201);
  assert.equal((await api('POST', '/api/users/s2/add-points', 't2', { points: 5, reason: 'x' })).status, 403, 'not their student');

  // Student study rooms are not a teacher's business either.
  const study = (await api('POST', '/api/live-sessions', 's1', { title: 'ours' })).body.session_id;
  assert.equal((await api('GET', '/api/live-sessions', 't2')).body.some((s) => s.session_id === study), false);
  const sock = await openSocket(srv.base, T.t2);
  assert.equal((await join(sock, study)).ok, false);
  sock.close();
});

// ---- Study groups -------------------------------------------------------------

const newGroup = async (who = 's1') => (await api('POST', '/api/study-groups', who, { name: 'Night owls', subject: 'Mathematics' })).body;

test('study group: members share a call, chat, whiteboard and notes; outsiders get nothing', async () => {
  const g = await newGroup();
  assert.equal((await api('POST', '/api/study-groups/join', 's2', { invite_code: g.invite_code.toLowerCase() })).status, 200);
  const path = `/api/study-groups/${g.group_id}`;

  // Two members press Start at once: one call.
  const [c1, c2] = await Promise.all(['s1', 's2'].map((u) => api('POST', `${path}/call`, u)));
  assert.equal(c1.body.session_id, c2.body.session_id);
  assert.equal(await LiveSession.countDocuments({ group_id: g.group_id }), 1);
  const callId = c1.body.session_id;
  const board = (await api('POST', '/api/whiteboard', 's1', { name: 'B', group_id: g.group_id })).body.session_id;
  const note = (await api('POST', '/api/notes', 's1', { title: 'Shared', group_id: g.group_id })).body;

  const [a, b, out] = await Promise.all(['s1', 's2', 's3'].map((u) => openSocket(srv.base, T[u])));
  assert.equal((await join(a, callId)).ok, true);
  assert.equal((await join(b, callId)).ok, true);
  assert.equal((await b.emitWithAck('join_chat_room', { session_id: g.group_id })).ok, true);
  const got = next(b, 'new_chat_message');
  assert.equal((await api('POST', '/api/session-chat', 's1', { session_id: g.group_id, message: 'hi' })).status, 201);
  assert.equal((await got).message, 'hi');
  const sync = next(b, 'wb_state_sync');
  b.emit('wb_join', { session_id: board });
  assert.equal((await sync).can_draw, true, 'every member can draw');
  assert.equal((await api('PATCH', `/api/notes/${note.note_id}`, 's2', { content: 'edited', expected_version: 1 })).status, 200);
  const page = (await api('GET', path, 's2')).body;
  assert.deepEqual([page.members.length, page.call.in_call, page.whiteboards.length, page.notes.length], [2, 2, 1, 1]);

  // s3 is a student but not a member; t1 is a teacher. Neither can tell the group exists.
  for (const who of ['s3', 't1']) {
    assert.equal((await api('GET', path, who)).status, 404);
    assert.equal((await api('POST', `${path}/call`, who)).status, 404);
    assert.equal((await api('GET', `/api/notes/${note.note_id}`, who)).status, 403);
    assert.equal((await api('GET', `/api/notes?group_id=${g.group_id}`, who)).status, 403);
    assert.equal((await api('GET', `/api/whiteboard/${board}`, who)).status, 403);
    assert.equal((await api('GET', `/api/session-chat/${g.group_id}`, who)).status, 403);
    assert.equal((await api('POST', '/api/whiteboard', who, { name: 'B', group_id: g.group_id })).status, 403);
    for (const url of ['/api/live-sessions', '/api/whiteboard', '/api/notes']) {
      assert.equal(JSON.stringify((await api('GET', url, who)).body).includes(g.group_id), false, `${url} leaks to ${who}`);
    }
  }
  assert.equal((await join(out, callId)).ok, false);
  assert.equal((await out.emitWithAck('join_chat_room', { session_id: g.group_id })).ok, false);

  // Removed: out of the call, chat and whiteboard at once, and the old code no longer works.
  assert.equal((await api('DELETE', `${path}/members/s1`, 's2')).status, 403, 'only the owner removes');
  const forced = next(b, 'forced_leave');
  assert.equal((await api('DELETE', `${path}/members/s2`, 's1')).status, 200);
  assert.equal((await forced).reason, 'left_group');
  const silent = next(b, 'new_chat_message', 400);
  await api('POST', '/api/session-chat', 's1', { session_id: g.group_id, message: 'secret' });
  assert.equal(await silent, null);
  const noDraw = next(a, 'wb_draw', 300);
  b.emit('wb_draw', { session_id: board, action: { id: 'x' } });
  assert.equal(await noDraw, null);
  assert.equal((await join(b, callId)).ok, false);
  assert.equal((await api('GET', `/api/notes/${note.note_id}`, 's2')).status, 403);
  assert.equal((await api('POST', '/api/study-groups/join', 's2', { invite_code: g.invite_code })).status, 404);
  [a, b, out].forEach((s) => s.close());
});

test('study group: twelve people using one invite at once fill exactly eight places', async () => {
  const g = await newGroup();
  const tokens = await Promise.all(Array.from({ length: 12 }, async (_, i) => (await register(`g${i}@test.dev`)).body.token));
  const rs = await Promise.all(tokens.flatMap((token) => [0, 1].map(() => call(srv.base, 'POST', '/api/study-groups/join', { token, body: { invite_code: g.invite_code } }))));
  assert.deepEqual([...new Set(rs.map((r) => r.status))].sort(), [200, 409]);
  const { members } = await StudyGroup.findOne({ group_id: g.group_id }).lean();
  assert.equal(members.length, 8);
  assert.equal(new Set(members.map((m) => m.user_id)).size, 8);
});

test('study group: planning, ownership handover and deletion', async () => {
  const g = await newGroup();
  await api('POST', '/api/study-groups/join', 's2', { invite_code: g.invite_code });
  const path = `/api/study-groups/${g.group_id}`;
  const scheduled_for = new Date(Date.now() + 3_600_000).toISOString();
  assert.equal((await api('POST', '/api/live-sessions', 's2', { title: 'Revision', group_id: g.group_id, scheduled_for })).status, 201);
  assert.equal((await api('GET', path, 's1')).body.planned.length, 1);
  const note = (await api('POST', '/api/notes', 's1', { title: 'Mine', group_id: g.group_id })).body;

  assert.equal((await api('DELETE', path, 's2')).status, 403);
  await api('POST', `${path}/leave`, 's1');
  assert.equal((await api('GET', path, 's1')).status, 404);
  assert.equal((await api('GET', path, 's2')).body.creator_id, 's2', 'the next member takes over');
  assert.equal((await api('DELETE', path, 's2')).status, 200);
  assert.equal((await api('GET', path, 's2')).status, 404);
  assert.equal((await api('GET', `/api/notes/${note.note_id}`, 's1')).body.group_id, null, 'the author keeps the note');
  assert.equal((await api('GET', `/api/notes/${note.note_id}`, 's2')).status, 403);
});

test('study group: teachers cannot create or join one', async () => {
  const g = await newGroup();
  assert.equal((await api('POST', '/api/study-groups', 't1', { name: 'x' })).status, 403);
  assert.equal((await api('POST', '/api/study-groups/join', 't1', { invite_code: g.invite_code })).status, 403);
});

// ---- Whiteboard -------------------------------------------------------------

test('whiteboard: permissions, relay, and strokes survive everyone leaving', async () => {
  const id = (await api('POST', '/api/whiteboard', 's1', { name: 'B' })).body.session_id;
  const [owner, guest] = await Promise.all([openSocket(srv.base, T.s1), openSocket(srv.base, T.s2)]);
  const enter = async (s) => { const p = next(s, 'wb_state_sync'); s.emit('wb_join', { session_id: id }); return p; };
  assert.equal((await enter(owner)).can_draw, true);
  assert.equal((await enter(guest)).can_draw, false);

  const quiet = next(owner, 'wb_draw', 300);
  guest.emit('wb_draw', { session_id: id, action: { id: 'g1' } });
  assert.equal(await quiet, null, 'viewer cannot draw');

  const seen = next(guest, 'wb_draw');
  owner.emit('wb_draw', { session_id: id, action: { id: 'a1', tool: 'pen' } });
  assert.equal((await seen).action.id, 'a1');
  owner.emit('wb_draw', { session_id: id, action: { id: 'a1', tool: 'pen' } }); // re-delivery
  await wait(100);
  owner.close(); guest.close();
  await wait(300);
  assert.deepEqual((await api('GET', `/api/whiteboard/${id}`, 's1')).body.actions.map((a) => a.id), ['a1']);
});

// ---- Robustness -------------------------------------------------------------

test('malformed packets on every event never crash the server', async () => {
  const events = ['join_video_session', 'leave_video_session', 'end_video_session', 'remove_participant', 'send_offer', 'send_answer',
    'send_ice_candidate', 'toggle_audio', 'toggle_video', 'toggle_screen_share', 'join_chat_room', 'leave_chat_room', 'join_poll_rooms',
    'leave_poll_rooms', 'wb_join', 'wb_leave', 'wb_draw', 'wb_undo', 'wb_redo', 'wb_clear', 'wb_save'];
  const s = await openSocket(srv.base, T.s2);
  for (const e of events) {
    for (const p of [undefined, null, 'x', 42, [], {}, { session_id: { $ne: null } }, { session_id: '__proto__', target_socket_id: 1 }]) s.emit(e, p);
    s.emit(e);
  }
  await wait(500);
  assert.equal((await fetch(`${srv.base}/api/health`)).status, 200);
  assert.equal(srv.child.exitCode, null);
  s.close();
});

test('deleting a course removes its enrollments', async () => {
  await api('DELETE', '/api/courses/c3', 't2');
  assert.equal(await Enrollment.countDocuments({ course_id: 'c3' }), 0);
});

test('metrics are hidden without a token; health reports the database', async () => {
  assert.equal((await call(srv.base, 'GET', '/api/metrics')).status, 404);
  assert.equal((await call(srv.base, 'GET', '/api/health')).body.database, 'connected');
});

test('browsers may call PUT (whiteboard save) from the frontend origin', async () => {
  const r = await fetch(`${srv.base}/api/whiteboard/x/actions`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'PUT' } });
  assert.match(r.headers.get('access-control-allow-methods'), /PUT/);
  const bad = await fetch(`${srv.base}/api/health`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(bad.status, 403);
});

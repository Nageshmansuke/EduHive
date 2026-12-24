import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';
import Redis from 'ioredis';
import { startServer, freshDb, closeDb, call, openSocket, next, join, wait, REDIS } from './helpers.js';
import { seedFixtures, loginAll, PASSWORD } from './fixtures.js';

/** Two server processes behind one Redis: everything real-time must work across them. */
const skip = REDIS ? false : 'set TEST_REDIS_URL to run';
let A; let B; let T;

before(async () => {
  if (skip) return;
  const r = new Redis(REDIS);
  await r.flushdb();
  await r.quit();
  await freshDb();
  A = await startServer(8192, { REDIS_URL: REDIS });
  B = await startServer(8193, { REDIS_URL: REDIS });
  await seedFixtures();
  T = await loginAll(A.base);
});
after(async () => {
  if (skip) return;
  if (A.child.exitCode === null && A.child.signalCode === null) await A.stop();
  await B.stop();
  await closeDb();
});

test('a chat message sent through A reaches a user on B', { skip }, async () => {
  const s = await openSocket(B.base, T.s2);
  await s.emitWithAck('join_chat_room', { session_id: 'open_room' });
  const got = next(s, 'new_chat_message');
  await call(A.base, 'POST', '/api/session-chat', { token: T.s1, body: { session_id: 'open_room', message: 'across' } });
  assert.equal((await got).message, 'across');
  s.close();
});

test('logout on A is honoured by B at once, despite B having cached the session', { skip }, async () => {
  const t = (await call(A.base, 'POST', '/api/auth/login', { body: { email: 's3@test.dev', password: PASSWORD } })).body.token;
  assert.equal((await call(B.base, 'GET', '/api/auth/me', { token: t })).status, 200);
  const s = await openSocket(B.base, t);
  await call(A.base, 'POST', '/api/auth/logout', { token: t });
  await wait(200);
  assert.equal((await call(B.base, 'GET', '/api/auth/me', { token: t })).status, 401);
  assert.equal(s.connected, false);
});

test('a video room spans instances: simultaneous join, signalling, end', { skip }, async () => {
  const id = (await call(A.base, 'POST', '/api/live-sessions', { token: T.s1, body: { title: 'x' } })).body.session_id;
  const [a, b] = [await openSocket(A.base, T.s1), await openSocket(B.base, T.s2)];
  const [ja, jb] = await Promise.all([join(a, id), join(b, id)]);
  assert.equal(Math.max(ja.participants.length, jb.participants.length), 2);
  const offer = next(b, 'receive_offer');
  a.emit('send_offer', { session_id: id, target_socket_id: b.id, offer: { sdp: 'x' } });
  assert.equal((await offer).from_socket_id, a.id);
  const ended = next(b, 'meeting_ended');
  a.emit('end_video_session', { session_id: id });
  assert.ok(await ended);
  a.close(); b.close();
});

test('whiteboard: an instance opening a board gets strokes not yet in MongoDB', { skip }, async () => {
  const id = (await call(A.base, 'POST', '/api/whiteboard', { token: T.s1, body: { name: 'B' } })).body.session_id;
  const a = await openSocket(A.base, T.s1);
  const sa = next(a, 'wb_state_sync');
  a.emit('wb_join', { session_id: id });
  await sa;
  a.emit('wb_draw', { session_id: id, action: { id: 'fresh' } });
  await wait(50);
  const b = await openSocket(B.base, T.s2);
  const sb = next(b, 'wb_state_sync', 6000);
  b.emit('wb_join', { session_id: id });
  assert.deepEqual((await sb).actions.map((x) => x.id), ['fresh']);
  const live = next(b, 'wb_draw');
  a.emit('wb_draw', { session_id: id, action: { id: 'second' } });
  assert.equal((await live).action.id, 'second');
  a.close(); b.close();
});

test('rate limits are shared: attempts on A count on B', { skip }, async () => {
  const guess = (srv) => call(srv.base, 'POST', '/api/auth/login', { body: { email: 'victim@test.dev', password: 'wrong' } });
  for (let i = 0; i < 5; i += 1) { await guess(A); await guess(B); }
  assert.equal((await guess(A)).status, 429);
  assert.equal((await guess(B)).status, 429);
});

test('killing A leaves no ghost participants for people joining through B', { skip }, async () => {
  const id = (await call(B.base, 'POST', '/api/live-sessions', { token: T.t1, body: { title: 'ghost', course_id: 'c1' } })).body.session_id;
  const a = await openSocket(A.base, T.t1);
  await join(a, id);
  A.child.kill('SIGKILL');
  await wait(300);
  const b = await openSocket(B.base, T.s1);
  const j = await join(b, id);
  assert.deepEqual(j.participants.map((p) => p.user_id), ['s1']);
  b.close();
});

test('when Redis dies the REST API and chat keep answering quickly', { skip }, async (t) => {
  const redis = spawn('redis-server', ['--port', '6398', '--save', ''], { stdio: 'ignore' });
  const started = await new Promise((r) => { redis.once('error', () => r(false)); setTimeout(() => r(true), 500); });
  if (!started) return t.skip('redis-server is not installed on this machine');
  const C = await startServer(8194, { REDIS_URL: 'redis://127.0.0.1:6398', LOG_LEVEL: 'silent' });
  const send = () => call(C.base, 'POST', '/api/session-chat', { token: T.s1, body: { session_id: 'open_room', message: 'x' } });
  assert.equal((await send()).status, 201);
  redis.kill('SIGKILL');
  await wait(300);
  const start = Date.now();
  assert.equal((await call(C.base, 'GET', '/api/courses', { token: T.s1 })).status, 200);
  assert.equal((await send()).status, 201);
  assert.ok(Date.now() - start < 1500, `took ${Date.now() - start} ms`);
  assert.equal((await call(C.base, 'GET', '/api/health')).body.redis, 'degraded');
  await C.stop();
  return undefined;
});

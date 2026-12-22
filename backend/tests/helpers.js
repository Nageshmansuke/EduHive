import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { io as connect } from 'socket.io-client';

/**
 * Integration tests start real server processes and use a throwaway database.
 *   TEST_MONGO_URL (default mongodb://127.0.0.1:27017)
 *   TEST_REDIS_URL (optional: enables the two-instance tests)
 * The database name is fixed and always dropped, so your real data is never used.
 */
const backendDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MONGO = process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27017';
export const REDIS = process.env.TEST_REDIS_URL || '';
export const DB = 'eduhive_automated_test';
if (/mongodb\+srv|mongodb\.net/.test(MONGO)) throw new Error('Refusing to run tests against MongoDB Atlas.');

export const startServer = async (port, env = {}) => {
  const child = spawn('node', ['app.js'], {
    cwd: backendDir,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', NODE_ENV: 'production', PORT: String(port), MONGO_URL: MONGO, DB_NAME: DB,
      JWT_SECRET: 'test-secret-test-secret-test-secret-0123', CORS_ORIGINS: 'http://localhost:3000',
      GEMINI_API_KEY: '', LOG_LEVEL: 'error', RATE_LIMIT_CHAT_MAX: '1000', ...env
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/api/health`)).ok) {
        return { base, child, output: () => output, stop: () => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }) };
      }
    } catch { /* not up yet */ }
    await wait(100);
  }
  child.kill('SIGKILL');
  throw new Error(`Server did not start:\n${output}`);
};

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const freshDb = async () => {
  if (mongoose.connection.readyState !== 1) await mongoose.connect(MONGO, { dbName: DB });
  await mongoose.connection.db.dropDatabase();
};
export const closeDb = () => mongoose.disconnect();

export const call = async (base, method, url, { token, body, headers } = {}) => {
  const isForm = body instanceof FormData;
  const res = await fetch(base + url, {
    method,
    headers: { ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, body: json, text, headers: res.headers };
};

export const openSocket = (base, token) => new Promise((resolve, reject) => {
  const s = connect(base, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  s.once('connect', () => resolve(s));
  s.once('connect_error', reject);
});
/** Next event, or null if it does not arrive in time. */
export const next = (socket, event, ms = 1500) => new Promise((resolve) => {
  const timer = setTimeout(() => { socket.off(event, on); resolve(null); }, ms);
  const on = (data) => { clearTimeout(timer); resolve(data ?? {}); };
  socket.once(event, on);
});
export const join = async (socket, session_id) => {
  const ok = next(socket, 'session_joined');
  const no = next(socket, 'join_rejected');
  socket.emit('join_video_session', { session_id });
  return Promise.race([ok.then((d) => (d ? { ok: true, ...d } : new Promise(() => {}))), no.then((d) => (d ? { ok: false, ...d } : { ok: false, reason: 'timeout' }))]);
};

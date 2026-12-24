import crypto from 'crypto';
import UserSession from '../models/UserSession.js';
import User from '../models/User.js';
import { verifySessionToken } from '../config/jwt.js';
import { cached, invalidateTags } from '../utils/cache.js';

// Upper bound on how long a revoked session could survive on another instance
// if the Redis invalidation message were lost.
const AUTH_CACHE_TTL_MS = Math.max(Number(process.env.AUTH_CACHE_TTL_MS) || 30_000, 0);

const USER_CONTEXT_PROJECTION = {
  _id: 0, user_id: 1, email: 1, name: 1, role: 1, picture: 1, is_blocked: 1, blocked_reason: 1,
  bio: 1, institution: 1, subject_specialty: 1, subjects: 1, teacher_request: 1, preferences: 1, points: 1, tier: 1, created_at: 1
};

/** Only this digest is stored, so a leaked database cannot be used to log in as anyone. */
export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
export const userTag = (userId) => `user:${userId}`;

export const createSession = async ({ token, userId, expiresAt }) =>
  UserSession.create({ user_id: userId, session_token: hashToken(token), expires_at: expiresAt });

/**
 * Verify the JWT signature (CPU only), then load session + user. The two reads
 * run in parallel and are cached briefly, so an active user costs zero database
 * round trips per request instead of two sequential ones.
 */
export const resolveSessionUser = async (token) => {
  if (!token) return { ok: false, status: 401, error: 'Authentication required' };

  let payload;
  try {
    payload = verifySessionToken(token);
  } catch {
    return { ok: false, status: 401, error: 'Authentication failed' };
  }

  const tokenHash = hashToken(token);
  const context = await cached(
    `auth:${tokenHash}`,
    { ttlMs: AUTH_CACHE_TTL_MS, tags: [userTag(payload.user_id)] },
    async () => {
      const [session, user] = await Promise.all([
        UserSession.findOne({ session_token: tokenHash }, { _id: 0, user_id: 1, expires_at: 1 }).lean(),
        User.findOne({ user_id: payload.user_id }, USER_CONTEXT_PROJECTION).lean()
      ]);
      if (!session || !user || session.user_id !== user.user_id) return null;
      return { expiresAt: new Date(session.expires_at).getTime(), user };
    }
  );

  if (!context) return { ok: false, status: 401, error: 'Invalid or expired session' };
  if (context.expiresAt <= Date.now()) return { ok: false, status: 401, error: 'Session expired' };
  if (context.user.is_blocked) {
    return {
      ok: false,
      status: 403,
      error: 'Account suspended',
      message: context.user.blocked_reason || 'Your account has been suspended by an administrator.'
    };
  }
  return { ok: true, user: { ...context.user }, tokenHash };
};

/** Log one session out: delete it, drop cached copies, disconnect its sockets on every instance. */
export const revokeSession = async (io, userId, token) => {
  const tokenHash = hashToken(token);
  await UserSession.deleteOne({ session_token: tokenHash });
  invalidateTags(userTag(userId));
  io?.in(`session:${tokenHash}`).disconnectSockets(true);
};

/** Log every session of a user out (block, role change, password change), optionally keeping one. */
export const revokeAllSessions = async (io, userId, { exceptTokenHash } = {}) => {
  const filter = { user_id: userId };
  if (exceptTokenHash) filter.session_token = { $ne: exceptTokenHash };
  await UserSession.deleteMany(filter);
  invalidateTags(userTag(userId));
  if (!io) return;
  const target = io.in(`user:${userId}`);
  (exceptTokenHash ? target.except(`session:${exceptTokenHash}`) : target).disconnectSockets(true);
};

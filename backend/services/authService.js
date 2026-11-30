import UserSession from '../models/UserSession.js';
import User from '../models/User.js';
import { verifySessionToken } from '../config/jwt.js';

const USER_CONTEXT_PROJECTION = {
  _id: 0,
  user_id: 1,
  email: 1,
  name: 1,
  role: 1,
  picture: 1,
  is_blocked: 1,
  blocked_reason: 1,
  bio: 1,
  institution: 1,
  subject_specialty: 1,
  preferences: 1,
  points: 1,
  tier: 1,
  created_at: 1
};

/**
 * Verify a session JWT, validate the backing UserSession record and expiry,
 * load the user projection (excluding password), and reject blocked users.
 */
export const resolveSessionUser = async (token) => {
  if (!token) {
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  verifySessionToken(token);

  const session = await UserSession.findOne(
    { session_token: token },
    { _id: 0, user_id: 1, expires_at: 1 }
  );

  if (!session) {
    return { ok: false, status: 401, error: 'Invalid or expired session' };
  }

  const expiresAt = typeof session.expires_at === 'string'
    ? new Date(session.expires_at)
    : session.expires_at;

  if (expiresAt < new Date()) {
    await UserSession.deleteOne({ session_token: token });
    return { ok: false, status: 401, error: 'Session expired' };
  }

  const user = await User.findOne({ user_id: session.user_id }, USER_CONTEXT_PROJECTION);
  if (!user) {
    return { ok: false, status: 401, error: 'User not found' };
  }

  if (user.is_blocked) {
    return {
      ok: false,
      status: 403,
      error: 'Account suspended',
      message: user.blocked_reason || 'Your account has been suspended by an administrator.'
    };
  }

  return { ok: true, user };
};

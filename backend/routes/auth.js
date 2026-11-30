import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import UserSession from '../models/UserSession.js';
import { verifyToken, generateCsrfToken, extractBearerToken } from '../middleware/auth.js';
import { signSessionToken } from '../config/jwt.js';
import { validate } from '../middleware/validate.js';
import { authMutationLimiter } from '../middleware/rateLimiters.js';
import { loginBodySchema, registerBodySchema } from '../schemas/validation.js';

const router = express.Router();

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const isProduction = process.env.NODE_ENV === 'production';

// Self-service registration may only ever grant STUDENT or TEACHER.
// ADMIN accounts must be created by an existing admin via
// PATCH /api/admin/users/:user_id/role - never trust a client-supplied role
// beyond this whitelist.
const SELF_REGISTER_ROLES = ['STUDENT', 'TEACHER'];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const sessionCookieOptions = (maxAge) => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? 'none' : 'lax',
  maxAge,
  path: '/'
});

const csrfCookieOptions = (maxAge) => ({
  httpOnly: false,
  secure: isProduction,
  sameSite: isProduction ? 'none' : 'lax',
  maxAge,
  path: '/'
});

const issueSession = async (user, res, status) => {
  const token = signSessionToken({
    user_id: user.user_id,
    email: user.email,
    role: user.role,
    jti: crypto.randomUUID()
  });

  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_MS);

  // Opportunistically clear out this user's already-expired sessions so the
  // collection doesn't grow unbounded across repeated logins (the TTL index
  // will eventually reap them, but this keeps things tidy immediately).
  await UserSession.deleteMany({ user_id: user.user_id, expires_at: { $lt: new Date() } });

  await UserSession.create({
    user_id: user.user_id,
    session_token: token,
    expires_at: expiresAt
  });

  res.cookie('session_token', token, sessionCookieOptions(SESSION_MAX_AGE_MS));
  res.cookie('csrf_token', generateCsrfToken(), csrfCookieOptions(SESSION_MAX_AGE_MS));

  const isStudent = user.role === 'STUDENT';
  const userResponse = {
    user_id: user.user_id,
    email: user.email,
    name: user.name,
    role: user.role,
    // Achievement points/tiers are student-only — never expose to teachers/admins.
    points: isStudent ? (user.points || 0) : null,
    tier: isStudent ? (user.tier || 'BRONZE') : null
  };

  return res.status(status).json({ user: userResponse, token });
};

router.post('/register', authMutationLimiter, validate({ body: registerBodySchema }), async (req, res, next) => {
  try {
    const { email, password, name } = req.body;

    // Public registration always assigns STUDENT; any client-supplied role
    // (including ADMIN or TEACHER) is ignored/discarded.
    const userRole = 'STUDENT';

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingUser) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    // Create new user (model will hash password in pre-save hook).
    // Students start at BRONZE; teachers/admins get no achievement tier.
    const user = new User({
      email,
      name: name.trim(),
      password,
      role: userRole,
      points: 0,
      tier: userRole === 'STUDENT' ? 'BRONZE' : null
    });

    await user.save();

    return issueSession(user, res, 201);
  } catch (error) {
    return next(error);
  }
});

router.post('/login', authMutationLimiter, validate({ body: loginBodySchema }), async (req, res, next) => {
  try {
    const { email, password } = req.body;

    // Find user
    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user || !user.password) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Check password
    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.is_blocked) {
      return res.status(403).json({
        error: user.blocked_reason
          ? `Account suspended: ${user.blocked_reason}`
          : 'Your account has been suspended by an administrator.'
      });
    }

    return issueSession(user, res, 200);
  } catch (error) {
    return next(error);
  }
});

router.get('/me', verifyToken, async (req, res, next) => {
  try {
    const isStudent = req.user.role === 'STUDENT';
    const userResponse = {
      user_id: req.user.user_id,
      email: req.user.email,
      name: req.user.name,
      picture: req.user.picture,
      role: req.user.role,
      bio: req.user.bio || '',
      institution: req.user.institution || '',
      subject_specialty: req.user.subject_specialty || '',
      preferences: req.user.preferences || { email_notifications: true, study_reminders: true },
      is_blocked: !!req.user.is_blocked,
      points: isStudent ? (req.user.points || 0) : null,
      tier: isStudent ? (req.user.tier || 'BRONZE') : null,
      created_at: req.user.created_at
    };
    if (!req.cookies?.csrf_token) {
      res.cookie('csrf_token', generateCsrfToken(), csrfCookieOptions(SESSION_MAX_AGE_MS));
    }

    return res.status(200).json(userResponse);
  } catch (error) {
    return next(error);
  }
});

router.post('/logout', verifyToken, async (req, res, next) => {
  try {
    const token = extractBearerToken(req.headers.authorization) || req.cookies?.session_token;
    
    if (token) {
      await UserSession.deleteOne({ session_token: token });
    }

    res.clearCookie('session_token', sessionCookieOptions(0));
    res.clearCookie('csrf_token', csrfCookieOptions(0));

    return res.status(200).json({ message: 'Logged out successfully' });
  } catch (error) {
    return next(error);
  }
});

export default router;



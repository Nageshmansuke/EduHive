import express from 'express';
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import AuditLog from '../models/AuditLog.js';
import User from '../models/User.js';
import { verifyToken, generateCsrfToken, extractBearerToken } from '../middleware/auth.js';
import { signSessionToken } from '../config/jwt.js';
import { createSession, revokeSession } from '../services/authService.js';
import { validate } from '../middleware/validate.js';
import { authMutationLimiter } from '../middleware/rateLimiters.js';
import { log } from '../utils/logger.js';
import { isDemoLogin } from '../utils/demoAccounts.js';
import { loginBodySchema, registerBodySchema } from '../schemas/validation.js';

const router = express.Router();

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const isProduction = process.env.NODE_ENV === 'production';

// Compared against when the email is unknown, so "no such user" takes as long as
// "wrong password" and response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), 10);

// Creating an admin needs this secret from the server's settings. Too short or
// missing means admin registration is off.
const ADMIN_CODE = (process.env.ADMIN_SIGNUP_CODE || '').trim();
const adminSignupOpen = ADMIN_CODE.length >= 16;
if (ADMIN_CODE && !adminSignupOpen) log.warn('ADMIN_SIGNUP_CODE needs at least 16 characters; admin registration is off');
const sha256 = (text) => crypto.createHash('sha256').update(text).digest();
const isAdminCode = (code) => adminSignupOpen && crypto.timingSafeEqual(sha256(String(code || '').trim()), sha256(ADMIN_CODE));

const ROLE_NAMES = { STUDENT: 'a student', TEACHER: 'a teacher', ADMIN: 'an admin' };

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

  await createSession({ token, userId: user.user_id, expiresAt });

  res.cookie('session_token', token, sessionCookieOptions(SESSION_MAX_AGE_MS));
  res.cookie('csrf_token', generateCsrfToken(), csrfCookieOptions(SESSION_MAX_AGE_MS));

  const isStudent = user.role === 'STUDENT';
  const userResponse = {
    user_id: user.user_id,
    email: user.email,
    name: user.name,
    picture: user.picture,
    role: user.role,
    subjects: user.subjects || [],
    teacher_request: user.teacher_request?.status || null,
    // Achievement points/tiers are student-only — never expose to teachers/admins.
    points: isStudent ? (user.points || 0) : null,
    tier: isStudent ? (user.tier || 'BRONZE') : null
  };

  return res.status(status).json({ user: userResponse, token });
};

router.post('/register', authMutationLimiter, validate({ body: registerBodySchema }), async (req, res, next) => {
  try {
    const { email, password, name, role, subjects, admin_code } = req.body;

    // Nobody can give themselves power by choosing a role:
    //   ADMIN    needs the secret code from the server's settings
    //   TEACHER  starts as a student with a request that an admin approves
    if (role === 'ADMIN' && !isAdminCode(admin_code)) {
      return res.status(403).json({ error: adminSignupOpen ? 'That admin code is not correct' : 'Admin registration is turned off on this server' });
    }
    const userRole = role === 'ADMIN' ? 'ADMIN' : 'STUDENT';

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
      ...(role === 'TEACHER' ? { teacher_request: { status: 'PENDING', subjects, requested_at: new Date() } } : {}),
      tier: userRole === 'STUDENT' ? 'BRONZE' : null
    });

    await user.save();
    if (userRole === 'ADMIN') {
      await AuditLog.create({ actor_id: user.user_id, actor_name: user.name, actor_role: 'ADMIN', action: 'REGISTER_ADMIN', target_type: 'USER', target_id: user.user_id, details: { email: user.email } });
    }

    return issueSession(user, res, 201);
  } catch (error) {
    return next(error);
  }
});

router.post('/login', authMutationLimiter, validate({ body: loginBodySchema }), async (req, res, next) => {
  try {
    const { email, password, role } = req.body;

    // The demo password is printed in the README. If demo data ever reaches a live
    // database, those accounts (one is an admin) must not open.
    if (isProduction && process.env.ALLOW_DEMO_ACCOUNTS !== 'true' && isDemoLogin(email, password)) {
      log.warn('demo account sign-in refused in production');
      return res.status(403).json({ error: 'Demo accounts are turned off on this site.' });
    }

    // Find user
    const user = await User.findOne({ email: email.toLowerCase().trim() });
    const passwordMatch = await bcrypt.compare(password, user?.password || DUMMY_HASH);
    if (!user?.password || !passwordMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.is_blocked) {
      return res.status(403).json({
        error: user.blocked_reason
          ? `Account suspended: ${user.blocked_reason}`
          : 'Your account has been suspended by an administrator.'
      });
    }

    // Checked after the password, so it reveals nothing to someone guessing emails.
    if (role && role !== user.role) {
      const waiting = role === 'TEACHER' && user.teacher_request?.status === 'PENDING';
      return res.status(403).json({
        error: waiting
          ? 'Your teacher account is waiting for admin approval. Until then, choose Student to sign in.'
          : `This is ${ROLE_NAMES[user.role]} account. Choose ${user.role[0]}${user.role.slice(1).toLowerCase()} to sign in.`
      });
    }

    return issueSession(user, res, 200);
  } catch (error) {
    return next(error);
  }
});

router.get('/me', verifyToken, async (req, res, next) => {
  try {
    // The site and the API are on different domains, so the site cannot read the
    // CSRF cookie itself. CORS lets only our own site read it from this reply.
    let csrfToken = req.cookies?.csrf_token;
    if (req.cookies?.session_token && !csrfToken) {
      csrfToken = generateCsrfToken();
      res.cookie('csrf_token', csrfToken, csrfCookieOptions(SESSION_MAX_AGE_MS));
    }
    const isStudent = req.user.role === 'STUDENT';
    const userResponse = {
      csrf_token: csrfToken || null,
      user_id: req.user.user_id,
      email: req.user.email,
      name: req.user.name,
      picture: req.user.picture,
      role: req.user.role,
      bio: req.user.bio || '',
      institution: req.user.institution || '',
      subject_specialty: req.user.subject_specialty || '',
      subjects: req.user.subjects || [],
      teacher_request: req.user.teacher_request?.status || null,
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
      await revokeSession(req.io, req.user.user_id, token);
    }

    res.clearCookie('session_token', sessionCookieOptions(0));
    res.clearCookie('csrf_token', csrfCookieOptions(0));

    return res.status(200).json({ message: 'Logged out successfully' });
  } catch (error) {
    return next(error);
  }
});

export default router;

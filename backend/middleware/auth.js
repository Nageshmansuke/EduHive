import crypto from 'crypto';
import { resolveSessionUser } from '../services/authService.js';

export const extractBearerToken = (authHeader) => {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
};

export const verifyToken = async (req, res, next) => {
  try {
    const token = extractBearerToken(req.headers.authorization) || req.cookies?.session_token;
    const result = await resolveSessionUser(token);

    if (!result.ok) {
      if (result.status === 403) {
        return res.status(403).json({
          error: result.error,
          message: result.message
        });
      }
      return res.status(result.status).json({ error: result.error });
    }

    req.user = result.user;
    req.tokenHash = result.tokenHash;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error.message);
    return res.status(401).json({ error: 'Authentication failed' });
  }
};

export const checkPermission = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Access denied',
        message: `This action requires ${allowedRoles.join(' or ')} role`
      });
    }

    next();
  };
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_EXEMPT_PATHS = new Set(['/api/auth/login', '/api/auth/register']);

export const generateCsrfToken = () => crypto.randomBytes(32).toString('hex');

export const verifyCsrf = (req, res, next) => {
  if (SAFE_METHODS.has(req.method) || CSRF_EXEMPT_PATHS.has(req.path)) {
    return next();
  }

  // Requests authenticating via explicit Bearer header or without a session
  // cookie (e.g. login/register) are not vulnerable to ambient cookie CSRF.
  if (req.headers.authorization?.startsWith('Bearer ') || !req.cookies?.session_token) {
    return next();
  }

  const cookieToken = req.cookies?.csrf_token;
  const headerToken = req.headers['x-csrf-token'];

  if (
    typeof cookieToken !== 'string' ||
    typeof headerToken !== 'string' ||
    cookieToken.length === 0 ||
    cookieToken.length !== headerToken.length
  ) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token' });
  }

  const a = Buffer.from(cookieToken);
  const b = Buffer.from(headerToken);
  if (!crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token' });
  }

  return next();
};

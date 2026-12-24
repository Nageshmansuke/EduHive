import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { getRedis } from '../config/redis.js';
import { clientIp } from '../utils/clientIp.js';
import { verifySessionToken } from '../config/jwt.js';

const DEFAULT_WINDOW_MS = Math.max(parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000, 1000);

const parseLimit = (envKey, fallback) => {
  const parsed = parseInt(process.env[envKey], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

// Normalize IPv4-mapped IPv6 addresses and mask IPv6 to its /64 prefix.
const safeIpKey = (req) => {
  const raw = clientIp(req);
  const ip = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return ip.includes(':') ? `${ip.split(':').slice(0, 4).join(':')}::/64` : ip;
};

const userOrIpKey = (req) => req.user?.user_id || safeIpKey(req);

/**
 * Whole colleges share one public IP, so limiting everyone by IP would lock a
 * campus out together. A valid token signature (no database call, cannot be
 * forged) moves the request into that user's own bucket; the rest stay per IP.
 */
const tokenUserOrIpKey = (req) => {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : req.cookies?.session_token;
  if (token) {
    try {
      return `u:${verifySessionToken(token).user_id}`;
    } catch { /* invalid token: fall through to the IP bucket */ }
  }
  return `ip:${safeIpKey(req)}`;
};

const loginEmail = (req) => (typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '');
const loginAccountKey = (req) => `${safeIpKey(req)}|${loginEmail(req)}`;

const createLimiter = ({ name, max, windowMs = DEFAULT_WINDOW_MS, message, keyGenerator = safeIpKey, skipSuccessfulRequests = false }) => {
  const redis = getRedis();
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator,
    message: { error: message },
    // Fail open: an unreachable Redis must not take the API down with it.
    passOnStoreError: true,
    ...(redis ? { store: new RedisStore({ prefix: `rl:${name}:`, sendCommand: (...args) => redis.call(...args) }) } : {})
  });
};

export const globalLimiter = createLimiter({
  name: 'global',
  max: parseLimit('RATE_LIMIT_GLOBAL_MAX', 1000),
  keyGenerator: tokenUserOrIpKey,
  message: 'Too many requests, please try again later.'
});

// Three layers against password guessing: per IP, per IP + account, and per account
// from anywhere (for guessing spread over many addresses). The last one is loose,
// so that a stranger cannot easily lock someone out of their own account.
export const authMutationLimiter = [
  createLimiter({
    name: 'auth-ip',
    max: parseLimit('RATE_LIMIT_AUTH_IP_MAX', 100),
    skipSuccessfulRequests: true,
    message: 'Too many authentication attempts, please try again later.'
  }),
  createLimiter({
    name: 'auth-account',
    max: parseLimit('RATE_LIMIT_AUTH_MAX', 10),
    skipSuccessfulRequests: true,
    keyGenerator: loginAccountKey,
    message: 'Too many authentication attempts, please try again later.'
  }),
  createLimiter({
    name: 'auth-email',
    max: parseLimit('RATE_LIMIT_AUTH_EMAIL_MAX', 100),
    skipSuccessfulRequests: true,
    keyGenerator: loginEmail,
    message: 'Too many authentication attempts, please try again later.'
  })
];

export const passwordLimiter = createLimiter({
  name: 'password', max: parseLimit('RATE_LIMIT_PASSWORD_MAX', 10), keyGenerator: userOrIpKey,
  message: 'Too many password change attempts, please try again later.'
});

export const aiGenerationLimiter = createLimiter({
  name: 'ai', max: parseLimit('RATE_LIMIT_AI_MAX', 30), keyGenerator: userOrIpKey,
  message: 'Too many AI requests, please slow down and try again shortly.'
});

export const aiPdfLimiter = createLimiter({
  name: 'ai-pdf', max: parseLimit('RATE_LIMIT_AI_PDF_MAX', 10), keyGenerator: userOrIpKey,
  message: 'Too many PDF summarization requests, please try again shortly.'
});

export const uploadLimiter = createLimiter({
  name: 'upload', max: parseLimit('RATE_LIMIT_UPLOAD_MAX', 30), keyGenerator: userOrIpKey,
  message: 'Too many file uploads, please try again shortly.'
});

export const chatLimiter = createLimiter({
  name: 'chat', windowMs: 10_000, max: parseLimit('RATE_LIMIT_CHAT_MAX', 20), keyGenerator: userOrIpKey,
  message: 'You are sending messages too quickly.'
});

export const groupJoinLimiter = createLimiter({
  name: 'group-join', max: parseLimit('RATE_LIMIT_GROUP_JOIN_MAX', 20), keyGenerator: userOrIpKey,
  message: 'Too many attempts to join a group. Please wait a few minutes.'
});

export const shareLimiter = createLimiter({
  name: 'share', max: parseLimit('RATE_LIMIT_SHARE_MAX', 30), keyGenerator: userOrIpKey,
  message: 'Too many share requests, please try again shortly.'
});

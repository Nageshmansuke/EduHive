import rateLimit from 'express-rate-limit';

const DEFAULT_WINDOW_MS = Math.max(parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000, 1000);

const parseLimit = (envKey, fallback) => {
  const parsed = parseInt(process.env[envKey], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

// Normalize IPv4-mapped IPv6 addresses and mask IPv6 /64 prefixes for safe fallback keys.
const safeIpKey = (req) => {
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  const ip = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  if (ip.includes(':')) {
    return ip.split(':').slice(0, 4).join(':') + '::/64';
  }
  return ip;
};

const userOrIpKey = (req) => req.user?.user_id || safeIpKey(req);

const createLimiter = ({ max, windowMs = DEFAULT_WINDOW_MS, message, keyGenerator, skipSuccessfulRequests = false }) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests,
    ...(keyGenerator ? { keyGenerator } : {}),
    message: { error: message }
  });

export const globalLimiter = createLimiter({
  max: parseLimit('RATE_LIMIT_GLOBAL_MAX', 1000),
  message: 'Too many requests from this IP, please try again later.'
});

export const authMutationLimiter = createLimiter({
  max: parseLimit('RATE_LIMIT_AUTH_MAX', 15),
  skipSuccessfulRequests: true,
  keyGenerator: safeIpKey,
  message: 'Too many authentication attempts, please try again later.'
});

export const passwordLimiter = createLimiter({
  max: parseLimit('RATE_LIMIT_PASSWORD_MAX', 10),
  keyGenerator: userOrIpKey,
  message: 'Too many password change attempts, please try again later.'
});

export const aiGenerationLimiter = createLimiter({
  max: parseLimit('RATE_LIMIT_AI_MAX', 30),
  keyGenerator: userOrIpKey,
  message: 'Too many AI requests, please slow down and try again shortly.'
});

export const aiPdfLimiter = createLimiter({
  max: parseLimit('RATE_LIMIT_AI_PDF_MAX', 10),
  keyGenerator: userOrIpKey,
  message: 'Too many PDF summarization requests, please try again shortly.'
});

export const uploadLimiter = createLimiter({
  max: parseLimit('RATE_LIMIT_UPLOAD_MAX', 30),
  keyGenerator: userOrIpKey,
  message: 'Too many file uploads, please try again shortly.'
});

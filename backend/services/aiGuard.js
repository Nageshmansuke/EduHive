import crypto from 'crypto';
import AiUsage from '../models/AiUsage.js';
import AiCache from '../models/AiCache.js';
import { AppError } from '../utils/errors.js';
import { aiTokens, aiRequests } from '../config/metrics.js';
import { log } from '../utils/logger.js';

/** Protects the Gemini key and budget: daily quota, concurrency cap, circuit breaker, result cache. */
const num = (key, fallback) => {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
export const DAILY_REQUESTS = num('AI_DAILY_REQUEST_LIMIT', 100);
const MAX_CONCURRENT = num('AI_MAX_CONCURRENCY', 8);
const MAX_QUEUE = num('AI_MAX_QUEUE', 40);
const QUEUE_WAIT_MS = 10_000;
const BREAKER_FAILURES = 5;
const BREAKER_OPEN_MS = 30_000;
const CACHE_DAYS = num('AI_CACHE_DAYS', 7);

const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n) => new Date(Date.now() + n * 86_400_000);

// ---- Daily quota -----------------------------------------------------------

/** Count one request against today's quota. Check and increment are one atomic operation. */
export const reserveQuota = async (userId) => {
  const day = today();
  try {
    await AiUsage.updateOne(
      { user_id: userId, day, requests: { $lt: DAILY_REQUESTS } },
      { $inc: { requests: 1 }, $setOnInsert: { expires_at: inDays(90) } },
      { upsert: true }
    );
  } catch (err) {
    // The document exists but its count is not below the limit, so the upsert
    // tried to insert a second one and the unique index refused it.
    if (err.code !== 11000) throw err;
    aiRequests.inc({ outcome: 'quota' });
    throw new AppError(`Daily AI limit reached (${DAILY_REQUESTS} requests). It resets at midnight UTC.`, 429);
  }
};

/** Give a request back when it failed on our side or was answered from the cache. */
export const refundQuota = (userId, { cacheHit = false } = {}) =>
  AiUsage.updateOne({ user_id: userId, day: today() }, { $inc: { requests: -1, ...(cacheHit ? { cache_hits: 1 } : {}) } })
    .catch((err) => log.warn('quota refund failed', { error: err.message }));

export const recordTokens = async (userId, usage) => {
  const input = usage?.promptTokenCount || 0;
  // Thinking tokens are billed as output.
  const output = (usage?.candidatesTokenCount || 0) + (usage?.thoughtsTokenCount || 0);
  aiTokens.inc({ direction: 'input' }, input);
  aiTokens.inc({ direction: 'output' }, output);
  if (!userId || !(input || output)) return;
  await AiUsage.updateOne({ user_id: userId, day: today() }, { $inc: { input_tokens: input, output_tokens: output } })
    .catch((err) => log.warn('token accounting failed', { error: err.message }));
};

export const getUsageToday = async (userId) => {
  const doc = await AiUsage.findOne({ user_id: userId, day: today() }, { _id: 0 }).lean();
  return { requests: doc?.requests || 0, limit: DAILY_REQUESTS, input_tokens: doc?.input_tokens || 0, output_tokens: doc?.output_tokens || 0 };
};

// ---- Concurrency cap (bulkhead) --------------------------------------------

let running = 0;
const waiting = [];
export const withAiSlot = async (fn) => {
  if (running >= MAX_CONCURRENT) {
    if (waiting.length >= MAX_QUEUE) throw new AppError('The AI assistant is busy. Please try again in a moment.', 503);
    await new Promise((resolve, reject) => {
      const entry = { resolve };
      entry.timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(entry), 1);
        reject(new AppError('The AI assistant is busy. Please try again in a moment.', 503));
      }, QUEUE_WAIT_MS);
      waiting.push(entry);
    });
  } else {
    running += 1;
  }
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve(); // hand the slot straight over
    } else {
      running -= 1;
    }
  }
};

// ---- Circuit breaker -------------------------------------------------------

const breaker = { failures: 0, openUntil: 0, probing: false };
export const assertBreakerClosed = () => {
  if (breaker.openUntil === 0) return;
  // After the cool-down, let one trial request through.
  if (Date.now() >= breaker.openUntil && !breaker.probing) {
    breaker.probing = true;
    return;
  }
  throw new AppError('The AI service is temporarily unavailable. Please try again shortly.', 503);
};
export const breakerSuccess = () => Object.assign(breaker, { failures: 0, openUntil: 0, probing: false });
export const breakerFailure = () => {
  breaker.failures += 1;
  breaker.probing = false;
  if (breaker.failures >= BREAKER_FAILURES) {
    breaker.openUntil = Date.now() + BREAKER_OPEN_MS;
    log.warn('AI circuit breaker open', { failures: breaker.failures });
  }
};

// ---- Result cache ----------------------------------------------------------

export const cacheKey = (...parts) => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(Buffer.isBuffer(p) ? p : String(p ?? '')).update('\0');
  return h.digest('hex');
};
export const readAiCache = async (key) => (await AiCache.findOne({ key, expires_at: { $gt: new Date() } }, { value: 1 }).lean())?.value || null;
export const writeAiCache = (key, value) =>
  AiCache.updateOne({ key }, { $set: { value, expires_at: inDays(CACHE_DAYS) } }, { upsert: true })
    .catch((err) => log.warn('AI cache write failed', { error: err.message }));

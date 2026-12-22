import crypto from 'crypto';
import { getRedis, createRedisConnection } from '../config/redis.js';
import { log } from './logger.js';

/**
 * In-process read-through cache.
 *
 *  - TTL:            every entry expires, so a missed invalidation heals itself.
 *  - Tags:           writes invalidate by tag ("courses", "user:<id>"), not by key.
 *  - Single-flight:  concurrent misses on one key share one database query, which
 *                    prevents a stampede when a hot key expires.
 *  - No stale write: a load that was in flight when its tag was invalidated is
 *                    returned to its caller but never stored.
 *  - Bounded:        least recently used entries are evicted past MAX_ENTRIES.
 *
 * With Redis, invalidations are published so every instance drops its own copy.
 * Values are shared between requests: treat them as read-only.
 */
const MAX_ENTRIES = Math.max(Number(process.env.CACHE_MAX_ENTRIES) || 5000, 100);
const CHANNEL = 'eduhive:cache:invalidate';
const instanceId = crypto.randomUUID();

const entries = new Map(); // key -> { value, expiresAt, tags }
const tagIndex = new Map(); // tag -> Set<key>
const inflight = new Map(); // key -> { promise, tags, stale }

export const cacheStats = { hits: 0, misses: 0, coalesced: 0, invalidations: 0 };

const isDisabled = () => process.env.CACHE_DISABLED === 'true';

const dropKey = (key) => {
  const entry = entries.get(key);
  if (!entry) return;
  entries.delete(key);
  for (const tag of entry.tags) {
    const keys = tagIndex.get(tag);
    if (!keys) continue;
    keys.delete(key);
    if (keys.size === 0) tagIndex.delete(tag);
  }
};

const storeEntry = (key, value, ttlMs, tags) => {
  dropKey(key);
  entries.set(key, { value, expiresAt: Date.now() + ttlMs, tags });
  for (const tag of tags) {
    if (!tagIndex.has(tag)) tagIndex.set(tag, new Set());
    tagIndex.get(tag).add(key);
  }
  while (entries.size > MAX_ENTRIES) dropKey(entries.keys().next().value);
};

/** Return the cached value for `key`, or run `loader` and cache its result. `null`/`undefined` are never cached. */
export const cached = async (key, { ttlMs, tags = [] }, loader) => {
  if (isDisabled()) return loader();

  const hit = entries.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    entries.delete(key); // move to the most-recently-used end
    entries.set(key, hit);
    cacheStats.hits += 1;
    return hit.value;
  }

  const pending = inflight.get(key);
  if (pending) {
    cacheStats.coalesced += 1;
    return pending.promise;
  }

  cacheStats.misses += 1;
  const record = { tags, stale: false, promise: null };
  record.promise = (async () => {
    try {
      const value = await loader();
      if (!record.stale && value !== null && value !== undefined) storeEntry(key, value, ttlMs, tags);
      return value;
    } finally {
      if (inflight.get(key) === record) inflight.delete(key);
    }
  })();
  inflight.set(key, record);
  return record.promise;
};

const invalidateLocal = (tags) => {
  cacheStats.invalidations += 1;
  for (const tag of tags) {
    for (const key of [...(tagIndex.get(tag) || [])]) dropKey(key);
    for (const [key, record] of inflight) {
      if (record.tags.includes(tag)) {
        record.stale = true;
        inflight.delete(key);
      }
    }
  }
};

/** Call AFTER the database write has succeeded. */
export const invalidateTags = (...tags) => {
  invalidateLocal(tags);
  const redis = getRedis();
  if (redis) {
    redis.publish(CHANNEL, JSON.stringify({ from: instanceId, tags })).catch((err) =>
      log.warn('cache invalidation publish failed; other instances rely on TTL', { error: err.message })
    );
  }
};

export const initCacheBus = async () => {
  const sub = createRedisConnection('cache-sub');
  if (!sub) return;
  sub.on('message', (_channel, raw) => {
    try {
      const { from, tags } = JSON.parse(raw);
      if (from !== instanceId && Array.isArray(tags)) invalidateLocal(tags);
    } catch (err) {
      log.warn('bad cache invalidation message', { error: err.message });
    }
  });
  await sub.subscribe(CHANNEL);
};

export const clearCache = () => {
  entries.clear();
  tagIndex.clear();
  for (const record of inflight.values()) record.stale = true;
  inflight.clear();
};

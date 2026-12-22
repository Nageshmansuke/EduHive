import Redis from 'ioredis';
import { log } from '../utils/logger.js';

/**
 * Redis is OPTIONAL. Without REDIS_URL the app runs as a single instance using
 * in-process state. With REDIS_URL, several instances share rate limits, video
 * room state, Socket.IO broadcasts and cache invalidations.
 */
let client = null;
const extraClients = [];

const connect = (role, options = {}) => {
  const c = new Redis(process.env.REDIS_URL, {
    connectionName: `eduhive-${role}`,
    maxRetriesPerRequest: 2,
    retryStrategy: (times) => Math.min(times * 200, 3000),
    ...options
  });
  c.on('error', (err) => log.error('redis error', { role, error: err.message }));
  return c;
};

export const isRedisEnabled = () => Boolean(process.env.REDIS_URL);

/** Shared command client, or null when Redis is not configured. */
export const getRedis = () => {
  if (!isRedisEnabled()) return null;
  if (!client) {
    const c = connect('main', { commandTimeout: 1000 });
    // Commands may wait for the very first connection. After that, an outage must
    // fail at once: queueing would make every HTTP request hang until Redis is back.
    c.once('ready', () => { c.options.enableOfflineQueue = false; });
    client = c;
  }
  return client;
};

/** Dedicated connection (a subscriber connection cannot run normal commands). */
export const createRedisConnection = (role) => {
  if (!isRedisEnabled()) return null;
  const c = connect(role);
  extraClients.push(c);
  return c;
};

export const closeRedis = async () => {
  const all = [client, ...extraClients].filter(Boolean);
  client = null;
  extraClients.length = 0;
  await Promise.allSettled(all.map((c) => c.quit()));
};

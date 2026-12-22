import { log } from '../utils/logger.js';

const intEnv = (key, fallback, min = 1) => Math.max(parseInt(process.env[key], 10) || fallback, min);

export const LIMITS = {
  connectionsPerUser: intEnv('SOCKET_MAX_CONNECTIONS_PER_USER', 5),
  joinsPerMinute: intEnv('SOCKET_JOIN_MAX_PER_MIN', 20),
  drawsPerSecond: intEnv('SOCKET_WB_DRAW_MAX_PER_SEC', 60),
  signalsPerSecond: intEnv('SOCKET_SIGNAL_MAX_PER_SEC', 200),
  whiteboardActionBytes: intEnv('SOCKET_MAX_WB_ACTION_BYTES', 16384, 1024),
  // Mesh video: every participant uploads one copy per other participant.
  // Past roughly 8 people an SFU is needed.
  videoParticipants: intEnv('SOCKET_MAX_VIDEO_PARTICIPANTS', 8, 2),
  whiteboardParticipants: intEnv('SOCKET_MAX_WB_PARTICIPANTS', 100, 2)
};

export const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 128;

/**
 * Register a handler that cannot take the process down.
 *
 * Socket.IO runs handlers directly on the event emitter, so an exception inside
 * one is an uncaught exception. A client controls the payload completely (it may
 * be missing, a string, or an array), so it is normalized to an object and any
 * throw or rejection is contained here.
 */
export const safeOn = (socket, event, handler) => {
  socket.on(event, async (...args) => {
    const last = args[args.length - 1];
    const ack = typeof last === 'function' ? last : () => {};
    const raw = args[0];
    const payload = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    try {
      await handler(payload, ack);
    } catch (err) {
      log.error('socket handler failed', { event, user_id: socket.data.user?.user_id, error: err.message });
      ack({ ok: false, error: 'Something went wrong' });
    }
  });
};

/** Fixed-window limiter, one per socket. */
export const createSocketLimiter = () => {
  const buckets = new Map();
  return (name, max, windowMs) => {
    const now = Date.now();
    const b = buckets.get(name);
    if (!b || now > b.resetAt) {
      buckets.set(name, { count: 1, resetAt: now + windowMs });
      return true;
    }
    b.count += 1;
    return b.count <= max;
  };
};

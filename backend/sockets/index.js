import { createAdapter } from '@socket.io/redis-adapter';
import { createRedisConnection, isRedisEnabled } from '../config/redis.js';
import { socketAuthMiddleware } from '../middleware/socketAuth.js';
import { initWhiteboardCluster, cleanupInactiveWhiteboards } from '../services/whiteboardState.js';
import { LIMITS, createSocketLimiter } from './helpers.js';
import { registerVideoHandlers } from './videoChat.js';
import { registerChatAndPollHandlers } from './chatPolls.js';
import { registerWhiteboardHandlers } from './whiteboard.js';
import { log } from '../utils/logger.js';

export const registerSockets = (io) => {
  // With Redis, io.to(room).emit() reaches sockets connected to any instance.
  if (isRedisEnabled()) {
    io.adapter(createAdapter(createRedisConnection('io-pub'), createRedisConnection('io-sub')));
  }
  initWhiteboardCluster(io);

  io.use(socketAuthMiddleware);

  // Cap on simultaneous sockets per user, per instance.
  io.use((socket, next) => {
    const mine = io.sockets.adapter.rooms.get(`user:${socket.data.user.user_id}`)?.size || 0;
    return mine >= LIMITS.connectionsPerUser ? next(new Error('Too many concurrent connections')) : next();
  });

  io.on('connection', (socket) => {
    const { user, tokenHash } = socket.data;
    // Addressable by user and by login session, so logout / block / password
    // change can cut live connections on every instance.
    socket.join([`user:${user.user_id}`, `session:${tokenHash}`]);
    log.debug('socket connected', { socket: socket.id, user_id: user.user_id });

    const allow = createSocketLimiter();
    const onLeave = [
      registerVideoHandlers(io, socket, allow),
      registerChatAndPollHandlers(io, socket, allow),
      registerWhiteboardHandlers(io, socket, allow)
    ];

    socket.on('disconnect', async (reason) => {
      log.debug('socket disconnected', { socket: socket.id, reason });
      await Promise.allSettled(onLeave.map((fn) => fn()));
    });
  });

  setInterval(() => {
    cleanupInactiveWhiteboards().catch((err) => log.error('whiteboard cleanup failed', { error: err.message }));
  }, 10 * 60 * 1000).unref();
};

import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import dotenv from 'dotenv';
import path from 'path';

import mongoose, { connectDatabase } from './config/database.js';
import { getJwtSecret } from './config/jwt.js';
import { initCacheBus } from './utils/cache.js';
import { closeRedis, getRedis, isRedisEnabled } from './config/redis.js';
import { requestMetrics, metricsHandler, watchSockets } from './config/metrics.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { globalLimiter } from './middleware/rateLimiters.js';
import { verifyToken, verifyCsrf } from './middleware/auth.js';
import { registerSockets } from './sockets/index.js';
import { uploadsDir, fileLinkOrLogin, serveProtectedUpload, setUploadHeaders } from './middleware/upload.js';
import { createGracefulShutdown } from './utils/shutdown.js';
import { startLeaderboardResetJob } from './jobs/leaderboardReset.js';
import { log } from './utils/logger.js';

import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import courseRoutes from './routes/courses.js';
import contentRoutes from './routes/content.js';
import pollRoutes from './routes/polls.js';
import leaderboardRoutes from './routes/leaderboard.js';
import aiRoutes from './routes/ai.js';
import whiteboardRoutes from './routes/whiteboard.js';
import sessionChatRoutes from './routes/sessionChat.js';
import notesRoutes from './routes/notes.js';
import adminRoutes from './routes/admin.js';
import progressRoutes from './routes/progress.js';
import fileRoutes from './routes/files.js';
import studyGroupRoutes from './routes/studyGroups.js';
import liveSessionRoutes from './routes/liveSessions.js';

dotenv.config();

// Fail fast if JWT_SECRET is missing or left at an insecure default.
try {
  getJwtSecret();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

// CORS origin list. Defaults to the local CRA dev server when unset so the
// app works out of the box; must be set explicitly (comma-separated) in prod.
const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : ['http://localhost:3000'];

// Same-deployment Vercel URLs so preview/production frontend origins are allowed
// without a second deploy after the first URL is assigned.
if (process.env.VERCEL_URL) {
  allowedOrigins.push(`https://${process.env.VERCEL_URL}`);
}
if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
  allowedOrigins.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
}
if (process.env.VERCEL_BRANCH_URL) {
  allowedOrigins.push(`https://${process.env.VERCEL_BRANCH_URL}`);
}

const corsOriginHandler = (origin, callback) => {
  // Allow non-browser requests (no Origin header, e.g. curl/health checks).
  if (!origin || allowedOrigins.includes(origin)) {
    return callback(null, true);
  }
  const err = new Error(`Origin ${origin} not allowed by CORS`);
  err.status = 403;
  return callback(err);
};

const app = express();
// Number of reverse proxies in front of the app (Render, Nginx...). It must match
// reality: too high lets clients fake their IP and dodge per-IP limits.
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    credentials: true
  },
  transports: ['websocket', 'polling'],
  // Largest single message. Offers and strokes are far below this.
  maxHttpBufferSize: 128 * 1024
});
registerSockets(io);
watchSockets(io);

app.use(requestMetrics);
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors({
  origin: corsOriginHandler,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-ID', 'X-CSRF-Token'],
  exposedHeaders: ['X-Page', 'X-Limit', 'X-Has-More', 'X-Request-ID', 'RateLimit-Remaining', 'RateLimit-Reset'],
  maxAge: 7200 // let browsers cache the preflight instead of repeating it per call
}));
// Auth responses carry tokens, so they are never compressed (BREACH).
app.use(compression({ filter: (req, res) => !req.path.startsWith('/api/auth') && compression.filter(req, res) }));

const DB_STATE_LABELS = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
};

export const getHealthStatus = (readyState = mongoose.connection.readyState) => {
  const isConnected = readyState === 1;
  return {
    statusCode: isConnected ? 200 : 503,
    body: {
      status: isConnected ? 'healthy' : 'unhealthy',
      service: 'EduHive Backend',
      database: DB_STATE_LABELS[readyState] || 'disconnected',
      timestamp: new Date().toISOString()
    }
  };
};

// Liveness: is the process responsive? Failing this means "restart me".
app.get('/api/health/live', (req, res) => res.status(200).json({ status: 'alive' }));

// Readiness: can it serve traffic? Failing this means "stop routing to me".
let shuttingDown = false;
app.get(['/api/health', '/api/health/ready'], async (req, res) => {
  const { statusCode, body } = getHealthStatus();
  if (shuttingDown) return res.status(503).json({ ...body, status: 'shutting_down' });
  // Redis down is "degraded", not "down": REST still works from MongoDB.
  const redis = isRedisEnabled() ? (getRedis().status === 'ready' ? 'connected' : 'degraded') : 'not_configured';
  return res.status(statusCode).json({ ...body, redis });
});
app.get('/api/metrics', metricsHandler);

const defaultJsonParser = express.json({ limit: process.env.BODY_LIMIT || '2mb' });
const whiteboardJsonParser = express.json({ limit: process.env.WHITEBOARD_BODY_LIMIT || '15mb' });
// No urlencoded parser: only JSON is accepted, so a plain HTML form on another
// website cannot send a request that this API understands.

app.use(cookieParser());
app.use(globalLimiter);
app.use((req, res, next) =>
  req.path.startsWith('/api/whiteboard')
    ? whiteboardJsonParser(req, res, next)
    : defaultJsonParser(req, res, next)
);
app.use('/api', (req, res, next) => {
  // Personal data: shared caches must not keep it, browsers must ask before reusing it.
  res.set('Cache-Control', 'private, no-cache');
  next();
});
app.use(verifyCsrf);

app.use('/uploads/avatars', express.static(path.join(uploadsDir, 'avatars'), {
  setHeaders: setUploadHeaders, maxAge: '30d', immutable: true, index: false
}), (req, res) => {
  res.status(404).json({ error: 'Avatar not found' });
});
app.get('/uploads/*', fileLinkOrLogin, serveProtectedUpload);

app.use((req, res, next) => {
  req.io = io;
  next();
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/content', contentRoutes);
app.use('/api/polls', pollRoutes);
app.use('/api/leaderboard', leaderboardRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/whiteboard', whiteboardRoutes);
app.use('/api/session-chat', sessionChatRoutes);
app.use('/api/notes', notesRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/progress', progressRoutes);
app.use('/api/files', fileRoutes);
app.use('/api/study-groups', studyGroupRoutes);
app.use('/api/live-sessions', liveSessionRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 8001;
const HOST = '0.0.0.0';

let stopJobs = () => {};

const startServer = async () => {
  try {
    await connectDatabase();
    await initCacheBus();
    stopJobs = startLeaderboardResetJob(io);
    httpServer.listen(PORT, HOST, () => {
      log.info('EduHive backend started', {
        port: Number(PORT),
        redis: isRedisEnabled(),
        ai: Boolean(process.env.GEMINI_API_KEY),
        cors: allowedOrigins
      });
    });
  } catch (error) {
    log.error('failed to start server', { error: error.message });
    process.exit(1);
  }
};

process.on('unhandledRejection', (error) => {
  log.error('unhandled rejection', { error: error?.message, stack: error?.stack });
});

process.on('uncaughtException', (error) => {
  // State is unknown after this, so log it and let the platform restart us.
  log.error('uncaught exception', { error: error?.message, stack: error?.stack });
  if (!process.env.VERCEL) {
    process.exit(1);
  }
});

if (process.env.VERCEL) {
  // Connect in the background so a DB blip does not crash the whole function.
  connectDatabase().catch((error) => {
    console.error('Failed to connect database:', error);
  });
} else {
  startServer();
}

const gracefulShutdown = createGracefulShutdown({
  httpServer,
  io,
  mongoose,
  onStart: () => {
    shuttingDown = true; // readiness now fails, so the load balancer drains us
    stopJobs();
  },
  onEnd: closeRedis
});

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

export default app;

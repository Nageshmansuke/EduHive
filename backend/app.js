import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
 
import mongoose, { connectDatabase } from './config/database.js';
import { getJwtSecret } from './config/jwt.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { globalLimiter } from './middleware/rateLimiters.js';
import { verifyToken, verifyCsrf } from './middleware/auth.js';
import { socketAuthMiddleware } from './middleware/socketAuth.js';
import { handleVideoChat } from './sockets/videoChat.js';
import { uploadsDir, serveProtectedUpload } from './middleware/upload.js';
import { createGracefulShutdown } from './utils/shutdown.js';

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
import liveSessionRoutes from './routes/liveSessions.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === 'production';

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
app.set('trust proxy', 1);
const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    credentials: true
  },
  transports: ['websocket', 'polling']
});

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors({
  origin: corsOriginHandler,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-ID', 'X-CSRF-Token'],
  exposedHeaders: ['X-Page', 'X-Limit', 'X-Has-More']
}));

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
      service: 'Eduvi Backend',
      database: DB_STATE_LABELS[readyState] || 'disconnected',
      timestamp: new Date().toISOString()
    }
  };
};

app.get('/api/health', (req, res) => {
  const { statusCode, body } = getHealthStatus();
  res.status(statusCode).json(body);
});

const defaultJsonParser = express.json({ limit: process.env.BODY_LIMIT || '2mb' });
const whiteboardJsonParser = express.json({ limit: process.env.WHITEBOARD_BODY_LIMIT || '15mb' });
const defaultUrlParser = express.urlencoded({ extended: true, limit: process.env.BODY_LIMIT || '2mb' });
const whiteboardUrlParser = express.urlencoded({ extended: true, limit: process.env.WHITEBOARD_BODY_LIMIT || '15mb' });

app.use(globalLimiter);
app.use((req, res, next) =>
  req.path.startsWith('/api/whiteboard')
    ? whiteboardJsonParser(req, res, next)
    : defaultJsonParser(req, res, next)
);
app.use((req, res, next) =>
  req.path.startsWith('/api/whiteboard')
    ? whiteboardUrlParser(req, res, next)
    : defaultUrlParser(req, res, next)
);
app.use(cookieParser());
app.use(verifyCsrf);

app.use('/uploads/avatars', express.static(path.join(uploadsDir, 'avatars')), (req, res) => {
  res.status(404).json({ error: 'Avatar not found' });
});
app.get('/uploads/*', verifyToken, serveProtectedUpload);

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
app.use('/api/live-sessions', liveSessionRoutes);

io.use(socketAuthMiddleware);
handleVideoChat(io);

app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 8001;
const HOST = '0.0.0.0';

const startServer = async () => {
  try {
    await connectDatabase();
    
    httpServer.listen(PORT, HOST, () => {
      console.log(`\n${'='.repeat(60)}`);
      console.log(`🚀 Eduvi Backend Server Started`);
      console.log(`${'='.repeat(60)}`);
      console.log(`📡 HTTP Server:     http://${HOST}:${PORT}`);
      console.log(`🔌 Socket.IO:       Ready for real-time connections`);
      console.log(`🗄️  MongoDB:         Connected`);
      console.log(`🤖 AI Service:      ${process.env.GEMINI_API_KEY ? 'Google Gemini API' : 'Mock mode (no GEMINI_API_KEY set)'}`);
      console.log(`🔐 Auth:            JWT (email/password)`);
      console.log(`🌍 CORS Origins:    ${allowedOrigins.join(', ')}`);
      console.log(`${'='.repeat(60)}\n`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

process.on('unhandledRejection', (error) => {
  console.error('Unhandled Rejection:', error);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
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
  mongoose
});

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

export default app;

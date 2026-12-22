import { AppError } from '../utils/errors.js';
import { log } from '../utils/logger.js';

export const notFoundHandler = (req, res, next) => {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
};

export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const isProduction = process.env.NODE_ENV === 'production';

  let status = err.status || err.statusCode || 500;
  let error = err.message || 'Internal Server Error';
  let details = err.details;

  if (err.name === 'ValidationError') {
    status = 400;
    error = 'Validation Error';
    details = Object.values(err.errors || {}).map((e) => e.message);
  } else if (err.name === 'CastError') {
    status = 400;
    error = `Invalid value for ${err.path || 'parameter'}`;
    details = undefined;
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    error = 'Invalid JSON payload';
    details = undefined;
  } else if (err.name === 'MulterError') {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    error = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds size limit'
      : (err.message || 'File upload failed');
    details = undefined;
  } else if (err.code === 11000) {
    status = 409;
    error = 'A record with this information already exists';
    details = undefined;
  } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    status = 401;
    error = 'Authentication failed';
    details = undefined;
  }

  // Structured logging without req.body, tokens, cookies, or passwords.
  log[status >= 500 ? 'error' : 'warn']('request failed', {
    request_id: req.id,
    method: req.method,
    path: req.originalUrl.split('?')[0],
    status,
    user_id: req.user?.user_id || null,
    error: err.message,
    ...(status >= 500 && { stack: err.stack })
  });

  // Our own AppErrors are written for users; anything else might leak internals.
  if (status >= 500 && isProduction && !err.isOperational) {
    error = 'Internal Server Error';
    details = undefined;
  }

  return res.status(status).json({
    error,
    ...(details !== undefined && { details }),
    ...(status >= 500 && { request_id: req.id }),
    ...(!isProduction && { stack: err.stack })
  });
};

import { AppError } from '../utils/errors.js';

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
  console.error('Request Error:', {
    method: req.method,
    path: req.originalUrl,
    status,
    user_id: req.user?.user_id || null,
    message: err.message,
    ...(!isProduction && { stack: err.stack })
  });

  if (status >= 500 && isProduction) {
    error = 'Internal Server Error';
    details = undefined;
  }

  return res.status(status).json({
    error,
    ...(details !== undefined && { details }),
    ...(!isProduction && { stack: err.stack })
  });
};

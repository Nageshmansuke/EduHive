export class AppError extends Error {
  constructor(message, status = 500, { code, details } = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.isOperational = true;
    if (code) this.code = code;
    if (details !== undefined) this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Express 4 async route wrapper that forwards rejected promises to `next(err)`.
 */
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

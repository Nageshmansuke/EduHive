import { AppError } from '../utils/errors.js';

const formatIssues = (issues) =>
  issues.map((issue) => (issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message));

/**
 * Reusable Zod validation middleware for Express 4 (`params`, `query`, `body`).
 * Forwards validation failures to the centralized error handler as 400 AppError.
 */
export const validate = ({ body, query, params } = {}) => (req, res, next) => {
  const errors = [];

  if (params) {
    const result = params.safeParse(req.params);
    if (!result.success) errors.push(...formatIssues(result.error.issues));
    else req.params = result.data;
  }

  if (query) {
    const result = query.safeParse(req.query);
    if (!result.success) errors.push(...formatIssues(result.error.issues));
    else req.query = result.data;
  }

  if (body) {
    const result = body.safeParse(req.body ?? {});
    if (!result.success) errors.push(...formatIssues(result.error.issues));
    else req.body = result.data;
  }

  if (errors.length > 0) {
    return next(new AppError('Validation Error', 400, { details: errors }));
  }

  return next();
};

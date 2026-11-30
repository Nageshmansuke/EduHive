export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

/**
 * Parse and bound `page` and `limit` query parameters for skip/limit pagination.
 */
export const parsePagination = (
  query = {},
  { defaultLimit = DEFAULT_PAGE_LIMIT, maxLimit = MAX_PAGE_LIMIT } = {}
) => {
  const rawPage = Number.parseInt(query.page, 10);
  const rawLimit = Number.parseInt(query.limit, 10);

  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, maxLimit)
    : defaultLimit;
  const skip = (page - 1) * limit;

  return { page, limit, skip };
};

/**
 * Apply standard pagination metadata headers while keeping the response body as a raw array.
 */
export const applyPaginationHeaders = (res, { page, limit, hasMore }) => {
  res.set('X-Page', String(page));
  res.set('X-Limit', String(limit));
  res.set('X-Has-More', String(Boolean(hasMore)));
};

/**
 * Slice a `limit + 1` query result into `{ items, hasMore }`.
 */
export const slicePaginatedDocs = (docs, limit) => {
  const hasMore = docs.length > limit;
  const items = hasMore ? docs.slice(0, limit) : docs;
  return { items, hasMore };
};

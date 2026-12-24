/**
 * The visitor's address, for per-IP limits.
 *
 * On Render every request passes through Cloudflare and then a varying number of
 * Render proxies, so counting X-Forwarded-For hops finds one of their addresses.
 * Cloudflare writes the real one into CF-Connecting-IP and overwrites anything the
 * client sent. The header is only believed on Render (which sets RENDER=true):
 * anywhere else a client could make it up.
 */
export const clientIp = (req) =>
  (process.env.RENDER === 'true' && req.headers['cf-connecting-ip']) || req.ip || req.socket?.remoteAddress || 'unknown';

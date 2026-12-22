import crypto from 'crypto';
import * as prom from '@prometheus-io/client';
import { cacheStats } from '../utils/cache.js';

const client = prom.default?.Registry ? prom.default : prom;
export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry }); // CPU, memory, event-loop lag, GC

const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency by route',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry]
});

export const aiTokens = new client.Counter({
  name: 'ai_tokens_total', help: 'Gemini tokens used', labelNames: ['direction'], registers: [registry]
});
export const aiRequests = new client.Counter({
  name: 'ai_requests_total', help: 'AI requests by outcome', labelNames: ['outcome'], registers: [registry]
});

new client.Gauge({
  name: 'cache_operations', help: 'In-process cache counters since start', labelNames: ['result'], registers: [registry],
  collect() {
    for (const [k, v] of Object.entries(cacheStats)) this.set({ result: k }, v);
  }
});

export const watchSockets = (io) => new client.Gauge({
  name: 'socketio_connected_clients', help: 'Sockets connected to this instance', registers: [registry],
  collect() { this.set(io.engine.clientsCount); }
});

/** Adds X-Request-ID and records latency under the route pattern (never the raw URL, to keep label count bounded). */
export const requestMetrics = (req, res, next) => {
  const inbound = req.headers['x-request-id'];
  req.id = typeof inbound === 'string' && /^[\w-]{8,64}$/.test(inbound) ? inbound : crypto.randomUUID();
  res.set('X-Request-ID', req.id);
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched';
    httpDuration.observe({ method: req.method, route, status: res.statusCode }, Number(process.hrtime.bigint() - start) / 1e9);
  });
  next();
};

/** GET /api/metrics - disabled unless METRICS_TOKEN is set. */
export const metricsHandler = async (req, res) => {
  const expected = process.env.METRICS_TOKEN;
  const given = (req.headers.authorization || '').replace(/^Bearer /, '');
  const same = expected && given.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!same) return res.status(404).json({ error: 'Not found' });
  res.set('Content-Type', registry.contentType);
  return res.send(await registry.metrics());
};

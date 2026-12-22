/** Structured logs: one JSON object per line in production, readable text locally. */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const threshold = LEVELS[process.env.LOG_LEVEL] || LEVELS.info;

const write = (level, message, fields = {}) => {
  if (LEVELS[level] < threshold) return;
  const out = level === 'error' || level === 'warn' ? console.error : console.log;
  if (process.env.NODE_ENV === 'production') {
    out(JSON.stringify({ time: new Date().toISOString(), level, message, ...fields }));
  } else {
    const extra = Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : '';
    out(`[${level}] ${message}${extra}`);
  }
};

export const log = {
  debug: (m, f) => write('debug', m, f),
  info: (m, f) => write('info', m, f),
  warn: (m, f) => write('warn', m, f),
  error: (m, f) => write('error', m, f)
};

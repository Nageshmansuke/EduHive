import JobState from '../models/JobState.js';
import LeaderboardEntry from '../models/LeaderboardEntry.js';
import { invalidateTags } from '../utils/cache.js';
import { log } from '../utils/logger.js';

const CHECK_EVERY_MS = 10 * 60 * 1000;

/** ISO-8601 week, e.g. "2026-W52" (weeks start on Monday, UTC). */
export const isoWeek = (date = new Date()) => {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const week = Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};
export const isoMonth = (date = new Date()) => date.toISOString().slice(0, 7);

/** Atomically claim `period`. True for exactly one caller; the first ever run only records the period. */
export const claimPeriod = async (jobId, period) => {
  const previous = await JobState.findOneAndUpdate(
    { _id: jobId, period: { $ne: period } },
    { $set: { period, ran_at: new Date() } }
  );
  if (previous) return true;
  await JobState.updateOne({ _id: jobId }, { $setOnInsert: { period, ran_at: new Date() } }, { upsert: true })
    .catch((err) => { if (err.code !== 11000) throw err; });
  return false;
};

export const runLeaderboardResets = async (io, now = new Date()) => {
  const due = [];
  if (await claimPeriod('leaderboard-weekly', isoWeek(now))) due.push('weekly');
  if (await claimPeriod('leaderboard-monthly', isoMonth(now))) due.push('monthly');
  if (!due.length) return due;

  const reset = {};
  for (const p of due) {
    reset[`${p}_points`] = 0;
    reset[`${p}_rank`] = null;
  }
  await LeaderboardEntry.updateMany({}, { $set: reset });
  invalidateTags('leaderboard');
  io?.emit('leaderboard_updated');
  log.info('leaderboard counters reset', { periods: due });
  return due;
};

export const startLeaderboardResetJob = (io) => {
  const tick = () => runLeaderboardResets(io).catch((err) => log.error('leaderboard reset failed', { error: err.message }));
  tick();
  const timer = setInterval(tick, CHECK_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
};

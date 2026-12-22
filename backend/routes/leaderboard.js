import express from 'express';
import LeaderboardEntry from '../models/LeaderboardEntry.js';
import { verifyToken, checkPermission } from '../middleware/auth.js';
import { cached, invalidateTags } from '../utils/cache.js';

const router = express.Router();

// Leaderboard is a student feature. Teachers are excluded from viewing/participating.
const studentOrAdmin = checkPermission('STUDENT', 'ADMIN');

/** Return leaderboard rows for STUDENT accounts only (teachers never appear). */
const loadLeaderboard = async (sortField) => {
  const entries = await LeaderboardEntry.aggregate([
    { $sort: { [sortField]: -1 } },
    {
      $lookup: {
        from: 'users',
        localField: 'user_id',
        foreignField: 'user_id',
        pipeline: [
          { $match: { role: 'STUDENT' } },
          { $project: { _id: 0, user_id: 1 } }
        ],
        as: '_student'
      }
    },
    { $match: { '_student.0': { $exists: true } } },
    { $limit: 100 },
    { $project: { _id: 0, __v: 0, _student: 0 } }
  ]);

  return entries.map((entry, index) => ({
    ...entry,
    rank: index + 1
  }));
};

// Identical for every viewer and read far more often than it changes: recomputed
// at most once every 10 s per instance, however many students are watching.
const studentLeaderboardEntries = (sortField) =>
  cached(`leaderboard:${sortField}`, { ttlMs: 10_000, tags: ['leaderboard'] }, () => loadLeaderboard(sortField));

router.get('/overall', verifyToken, studentOrAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(await studentLeaderboardEntries('points'));
  } catch (error) {
    return next(error);
  }
});

router.get('/weekly', verifyToken, studentOrAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(await studentLeaderboardEntries('weekly_points'));
  } catch (error) {
    return next(error);
  }
});

router.get('/monthly', verifyToken, studentOrAdmin, async (req, res, next) => {
  try {
    return res.status(200).json(await studentLeaderboardEntries('monthly_points'));
  } catch (error) {
    return next(error);
  }
});

// Recomputes overall/weekly/monthly ranks. Restricted to ADMIN - previously
// any authenticated user could trigger this (cheap DoS via repeated N+1
// writes) and it also had no effect other users could rely on. Rewritten
// with bulkWrite so it's O(1) round trips instead of O(3n).
router.post('/refresh', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const buildRankOps = async (sortField, rankField) => {
      const entries = await LeaderboardEntry.find({}, { user_id: 1 }).sort({ [sortField]: -1 });
      return entries.map((entry, index) => ({
        updateOne: {
          filter: { user_id: entry.user_id },
          update: { $set: { [rankField]: index + 1 } }
        }
      }));
    };

    const ops = [
      ...(await buildRankOps('points', 'overall_rank')),
      ...(await buildRankOps('weekly_points', 'weekly_rank')),
      ...(await buildRankOps('monthly_points', 'monthly_rank'))
    ];

    if (ops.length > 0) {
      await LeaderboardEntry.bulkWrite(ops);
    }

    invalidateTags('leaderboard');
    req.io.emit('leaderboard_updated');

    return res.status(200).json({ message: 'Leaderboard refreshed successfully', entries_updated: ops.length });
  } catch (error) {
    return next(error);
  }
});

// Manual reset. The regular weekly/monthly reset runs in jobs/leaderboardReset.js.
router.post('/reset-weekly', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const result = await LeaderboardEntry.updateMany({}, { $set: { weekly_points: 0, weekly_rank: null } });
    invalidateTags('leaderboard');
    req.io.emit('leaderboard_updated');
    return res.status(200).json({ message: 'Weekly leaderboard reset', modified: result.modifiedCount });
  } catch (error) {
    return next(error);
  }
});

router.post('/reset-monthly', verifyToken, checkPermission('ADMIN'), async (req, res, next) => {
  try {
    const result = await LeaderboardEntry.updateMany({}, { $set: { monthly_points: 0, monthly_rank: null } });
    invalidateTags('leaderboard');
    req.io.emit('leaderboard_updated');
    return res.status(200).json({ message: 'Monthly leaderboard reset', modified: result.modifiedCount });
  } catch (error) {
    return next(error);
  }
});

export default router;

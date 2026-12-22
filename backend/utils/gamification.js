import User from '../models/User.js';
import LeaderboardEntry from '../models/LeaderboardEntry.js';
import UserProgress from '../models/UserProgress.js';
import StudyNote from '../models/StudyNote.js';
import { invalidateTags } from './cache.js';
import { userTag } from '../services/authService.js';

// Centralized point values for automatic, server-decided awards. Keeping
// these in one place means no route ever needs to trust a client-supplied
// point amount - see routes/users.js for the one exception (a capped,
// TEACHER/ADMIN-only manual award tool).
export const POINTS = {
  POLL_VOTE: 5,
  CONTENT_COMPLETE: 10,
  NOTE_CREATED: 5,
  QUIZ_MAX: 20
};

// Notes past this many per day still save, they just stop earning points.
export const MAX_REWARDED_NOTES_PER_DAY = 5;

/**
 * The only place that changes points. A single atomic update, so two awards
 * arriving together cannot overwrite each other (the previous read-modify-save
 * could lose one). Students only.
 */
export const awardPoints = async (user_id, points, reason) => {
  if (!points || points <= 0) return null;

  const total = { $add: [{ $ifNull: ['$points', 0] }, points] };
  const user = await User.findOneAndUpdate(
    { user_id, role: 'STUDENT' },
    [{
      $set: {
        points: total,
        tier: {
          $switch: {
            branches: [
              { case: { $gte: [total, 5000] }, then: 'PLATINUM' },
              { case: { $gte: [total, 2000] }, then: 'GOLD' },
              { case: { $gte: [total, 500] }, then: 'SILVER' }
            ],
            default: 'BRONZE'
          }
        },
        updated_at: '$$NOW'
      }
    }],
    { returnDocument: 'after', updatePipeline: true, projection: { _id: 0, name: 1, picture: 1, points: 1, tier: 1 } }
  ).lean();
  if (!user) return null;

  await LeaderboardEntry.updateOne(
    { user_id },
    {
      $inc: { weekly_points: points, monthly_points: points },
      $max: { points: user.points },
      $set: { name: user.name, picture: user.picture, tier: user.tier, last_updated: new Date() }
    },
    { upsert: true }
  );
  invalidateTags(userTag(user_id));

  return { points: user.points, tier: user.tier, added: points, reason };
};

// Simple day-granularity streak: same calendar day keeps the streak,
// exactly one day later extends it, any bigger gap resets it to 1.
export const touchStreak = (progress) => {
  const now = new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const today = Math.floor(now.getTime() / dayMs);

  if (!progress.last_activity) {
    progress.streak_days = 1;
  } else {
    const lastDay = Math.floor(new Date(progress.last_activity).getTime() / dayMs);
    const diff = today - lastDay;
    if (diff === 1) {
      progress.streak_days = (progress.streak_days || 0) + 1;
    } else if (diff > 1) {
      progress.streak_days = 1;
    }
    // diff === 0 (already active today) -> leave streak_days unchanged
  }

  progress.last_activity = now;
};

export const BADGE_CATALOG = [
  { id: 'first_steps', label: 'First Steps', check: (p) => p.content_completed.length >= 1 },
  { id: 'bookworm', label: 'Bookworm', check: (p) => p.content_completed.length >= 10 },
  { id: 'quiz_ace', label: 'Quiz Ace', check: (p) => p.quiz_attempts.some((q) => q.total_questions > 0 && q.score / q.total_questions >= 1) },
  { id: 'quiz_master', label: 'Quiz Master', check: (p) => p.quiz_attempts.length >= 5 },
  { id: 'note_taker', label: 'Note Taker', check: (p) => p.notes_created >= 5 },
  { id: 'streak_starter', label: 'Streak Starter', check: (p) => p.streak_days >= 3 },
  { id: 'streak_master', label: 'Streak Master', check: (p) => p.streak_days >= 7 }
];

// Re-evaluates the full badge catalog against the current progress doc and
// appends any newly-earned badges. Mutates `progress.badges` in place;
// caller is responsible for saving. Never trusts a client-supplied badge id.
export const evaluateBadges = (progress) => {
  const newlyAwarded = [];
  progress.badges = progress.badges || [];
  for (const badge of BADGE_CATALOG) {
    if (!progress.badges.includes(badge.id) && badge.check(progress)) {
      progress.badges.push(badge.id);
      newlyAwarded.push(badge);
    }
  }
  return newlyAwarded;
};

// Atomically fetches-or-creates a progress doc, avoiding the unique-index
// race that a plain findOne -> new -> save pattern has under concurrent
// requests for the same brand-new user. Shared by routes/progress.js and
// the demo data seed script so both go through one code path.
export const getOrCreateProgress = async (user_id) => {
  return UserProgress.findOneAndUpdate(
    { user_id },
    { $setOnInsert: { user_id } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
};

/** Recompute streak and badges after an activity and persist both. */
const recordActivity = async (progress) => {
  touchStreak(progress);
  const newlyAwardedBadges = evaluateBadges(progress);
  await UserProgress.updateOne(
    { user_id: progress.user_id },
    {
      $set: { streak_days: progress.streak_days, last_activity: progress.last_activity, updated_at: new Date() },
      ...(newlyAwardedBadges.length ? { $addToSet: { badges: { $each: newlyAwardedBadges.map((b) => b.id) } } } : {})
    }
  );
  return newlyAwardedBadges;
};

const readProgress = (user_id) => UserProgress.findOne({ user_id }, { _id: 0 }).lean();

/**
 * Student finished a content item. The "not already completed" test is part of
 * the update filter, so a double click or replay can only ever be paid once.
 */
export const trackContentCompletion = async (user_id, content_id, time_spent = 0) => {
  await getOrCreateProgress(user_id);
  const minutes = Math.max(0, Number(time_spent) || 0);

  const first = await UserProgress.updateOne(
    { user_id, 'content_completed.content_id': { $ne: content_id } },
    {
      $push: { content_completed: { content_id, completed_at: new Date(), time_spent: minutes } },
      $inc: { total_study_time: minutes }
    }
  );
  const isFirstCompletion = first.modifiedCount === 1;
  if (!isFirstCompletion) {
    await UserProgress.updateOne(
      { user_id, 'content_completed.content_id': content_id },
      { $set: { 'content_completed.$.completed_at': new Date() }, $inc: { 'content_completed.$.time_spent': minutes, total_study_time: minutes } }
    );
  }

  const progress = await readProgress(user_id);
  const newlyAwardedBadges = await recordActivity(progress);
  if (isFirstCompletion) await awardPoints(user_id, POINTS.CONTENT_COMPLETE, 'Completed course content');
  return { progress, newlyAwardedBadges };
};

/** Student attempted a quiz. Every attempt is recorded; only a trusted, first score per quiz can earn points. */
export const trackQuizAttempt = async (user_id, quiz_id, score, total_questions, { award = true } = {}) => {
  await getOrCreateProgress(user_id);
  const attempt = { quiz_id, score, total_questions, attempted_at: new Date() };

  const first = await UserProgress.updateOne(
    { user_id, 'quiz_attempts.quiz_id': { $ne: quiz_id } },
    { $push: { quiz_attempts: attempt } }
  );
  const isFirstAttempt = first.modifiedCount === 1;
  if (!isFirstAttempt) await UserProgress.updateOne({ user_id }, { $push: { quiz_attempts: attempt } });

  const progress = await readProgress(user_id);
  const newlyAwardedBadges = await recordActivity(progress);
  const pointsEarned = award && isFirstAttempt ? Math.round((score / total_questions) * POINTS.QUIZ_MAX) : 0;
  if (pointsEarned > 0) await awardPoints(user_id, pointsEarned, `Quiz score ${score}/${total_questions}`);
  return { progress, newlyAwardedBadges, pointsEarned };
};

/** Student created a note. */
export const trackNoteCreated = async (user) => {
  if (user.role !== 'STUDENT') return null;
  await getOrCreateProgress(user.user_id);
  await UserProgress.updateOne({ user_id: user.user_id }, { $inc: { notes_created: 1 } });
  const progress = await readProgress(user.user_id);
  await recordActivity(progress);

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const today = await StudyNote.countDocuments({ user_id: user.user_id, created_at: { $gte: startOfDay } });
  if (today <= MAX_REWARDED_NOTES_PER_DAY) await awardPoints(user.user_id, POINTS.NOTE_CREATED, 'Created a study note');
  return progress;
};

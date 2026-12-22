/**
 * Check that the hot queries use an index:  npm run explain
 * docsExamined should be close to nReturned; COLLSCAN means an index is missing.
 */
import mongoose, { connectDatabase } from '../config/database.js';
import Course from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import StudyNote from '../models/StudyNote.js';
import SessionChat from '../models/SessionChat.js';
import LiveSession from '../models/LiveSession.js';
import Poll from '../models/Poll.js';
import LeaderboardEntry from '../models/LeaderboardEntry.js';

const stages = (plan, out = []) => {
  if (!plan) return out;
  out.push(plan.indexName ? `${plan.stage}(${plan.indexName})` : plan.stage);
  [plan.queryPlan, plan.inputStage, ...(plan.inputStages || [])].forEach((p) => p && stages(p, out));
  return out.filter(Boolean);
};

await connectDatabase();
const user = (await Enrollment.findOne().lean())?.user_id;
const session = (await SessionChat.findOne().lean())?.session_id;
const queries = {
  'course catalogue': Course.find({ status: 'APPROVED' }).sort({ created_at: -1 }).limit(11),
  'my enrollments': Enrollment.find({ user_id: user }),
  'notes: mine or public': StudyNote.find({ $or: [{ user_id: user }, { is_public: true }] }).sort({ updated_at: -1 }).limit(21),
  'chat: newest page': SessionChat.find({ session_id: session }).sort({ created_at: -1, _id: -1 }).limit(51),
  'live lobby': LiveSession.find({ status: { $in: ['SCHEDULED', 'ACTIVE'] } }).sort({ created_at: -1 }).limit(50),
  'polls list': Poll.find({ poll_type: 'TEACHER' }).sort({ created_at: -1 }).limit(51),
  'leaderboard': LeaderboardEntry.find().sort({ points: -1 }).limit(100)
};
for (const [name, query] of Object.entries(queries)) {
  const { queryPlanner, executionStats: s } = await query.explain('executionStats');
  console.log(`${name.padEnd(24)} returned ${String(s.nReturned).padStart(4)}  docs examined ${String(s.totalDocsExamined).padStart(5)}  ${stages(queryPlanner.winningPlan).join(' < ')}`);
}
await mongoose.disconnect();

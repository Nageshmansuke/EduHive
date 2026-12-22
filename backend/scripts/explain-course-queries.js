
import 'dotenv/config';
import mongoose from 'mongoose';

import Course from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import User from '../models/User.js';

const email = process.env.EXPLAIN_STUDENT_EMAIL?.trim().toLowerCase();

if (!email) {
  throw new Error('EXPLAIN_STUDENT_EMAIL environment variable is required.');
}

function getStats(explain) {
  return {
    executionSuccess: explain.executionStats?.executionSuccess,
    nReturned: explain.executionStats?.nReturned,
    totalKeysExamined: explain.executionStats?.totalKeysExamined,
    totalDocsExamined: explain.executionStats?.totalDocsExamined,
    executionTimeMillis: explain.executionStats?.executionTimeMillis,
    winningPlan: explain.queryPlanner?.winningPlan,
  };
}

async function main() {
  await mongoose.connect(process.env.MONGO_URL, {
    dbName: process.env.DB_NAME || 'test_database',
    maxPoolSize: 2,
    serverSelectionTimeoutMS: 10000,
  });

  console.log('Connected to MongoDB.');

  const student = await User.findOne(
    { email },
    { _id: 0, user_id: 1, role: 1 }
  ).lean();

  if (!student || student.role !== 'STUDENT') {
    throw new Error('The supplied account was not found as a STUDENT.');
  }

  // Same course query shape as the student courses endpoint.
  const courseExplain = await Course.find(
    { status: 'APPROVED' },
    { _id: 0 }
  )
    .sort({ created_at: -1 })
    .skip(0)
    .limit(11)
    .explain('executionStats');

  // Same enrollment filter and projection as the student courses endpoint.
  const enrollmentExplain = await Enrollment.find(
    { user_id: student.user_id },
    { course_id: 1 }
  ).explain('executionStats');

  const [courseIndexes, enrollmentIndexes] = await Promise.all([
    Course.collection.indexes(),
    Enrollment.collection.indexes(),
  ]);

  console.log('\n=== COURSE QUERY ===');
  console.log(JSON.stringify(getStats(courseExplain), null, 2));

  console.log('\n=== ENROLLMENT QUERY ===');
  console.log(JSON.stringify(getStats(enrollmentExplain), null, 2));

  console.log('\n=== COURSE INDEXES ===');
  console.log(JSON.stringify(courseIndexes.map(i => ({
    name: i.name,
    key: i.key,
  })), null, 2));

  console.log('\n=== ENROLLMENT INDEXES ===');
  console.log(JSON.stringify(enrollmentIndexes.map(i => ({
    name: i.name,
    key: i.key,
  })), null, 2));
}

main()
  .catch(error => {
    console.error('Diagnostic failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });

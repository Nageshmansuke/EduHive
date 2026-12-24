/**
 * Replace ALL data with a clean, consistent demo data set.
 *
 *   npm run seed                              preview only: shows what would be deleted
 *   npm run seed -- --confirm <DB_NAME>       back up, wipe, seed, verify
 *   npm run seed:restore -- <backup folder>   put a backup back
 *
 * Every document and uploaded file is first copied to backend/backups/<time>/, and
 * nothing is deleted unless that copy is complete. The backup holds real user data
 * (including password hashes): keep it private and delete it when you are sure.
 *
 * Uploaded files live on the disk of the machine running this script, so run it
 * where the backend runs, or course files will be missing there.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import bcrypt from 'bcrypt';
import mongoose, { connectDatabase } from '../config/database.js';
import { uploadsDir } from '../middleware/upload.js';
import { evaluateBadges, POINTS } from '../utils/gamification.js';
import { isoWeek, isoMonth } from '../jobs/leaderboardReset.js';
import { makePdf } from './simplePdf.js';
import * as demo from './demoContent.js';

import User from '../models/User.js';
import Course from '../models/Course.js';
import Content from '../models/Content.js';
import Enrollment from '../models/Enrollment.js';
import Poll from '../models/Poll.js';
import StudyNote from '../models/StudyNote.js';
import NoteCollaboration from '../models/NoteCollaboration.js';
import LiveSession from '../models/LiveSession.js';
import SessionChat from '../models/SessionChat.js';
import ChatMessage from '../models/ChatMessage.js';
import SavedSummary from '../models/SavedSummary.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import UserProgress from '../models/UserProgress.js';
import LeaderboardEntry from '../models/LeaderboardEntry.js';
import JobState from '../models/JobState.js';
import '../models/AuditLog.js';
import '../models/AiCache.js';
import '../models/AiUsage.js';
import '../models/FileAttachment.js';
import StudyGroup, { newInviteCode } from '../models/StudyGroup.js';
import '../models/UserSession.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backupsDir = path.join(here, '..', 'backups');
const { EJSON } = mongoose.mongo.BSON;
const DAY = 86_400_000;
const START = Date.now();
const daysAgo = (n, minutes = 0) => new Date(START - n * DAY - minutes * 60_000);
const id = (prefix) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;

const args = process.argv.slice(2);
const argAfter = (name) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };

const listFiles = (dir) => (fs.existsSync(dir)
  ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
  : []);
const userCollections = async (db) => (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();

// ---- Backup and restore ------------------------------------------------------

const backup = async (db, names) => {
  const dir = path.join(backupsDir, new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(path.join(dir, 'collections'), { recursive: true });
  for (const name of names) {
    const file = path.join(dir, 'collections', `${name}.jsonl`);
    const out = fs.openSync(file, 'w');
    let written = 0;
    for await (const doc of db.collection(name).find()) {
      fs.writeSync(out, `${EJSON.stringify(doc, { relaxed: false })}\n`);
      written += 1;
    }
    fs.closeSync(out);
    const expected = await db.collection(name).countDocuments();
    const onDisk = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length;
    if (written !== expected || onDisk !== expected) throw new Error(`Backup of "${name}" is incomplete (${onDisk} of ${expected}). Nothing was deleted.`);
  }
  const files = listFiles(uploadsDir);
  fs.cpSync(uploadsDir, path.join(dir, 'uploads'), { recursive: true });
  for (const f of files) {
    if (fs.statSync(path.join(dir, 'uploads', f)).size !== fs.statSync(path.join(uploadsDir, f)).size) throw new Error(`Backup of file "${f}" is incomplete. Nothing was deleted.`);
  }
  return dir;
};

const wipe = async (db, names) => {
  for (const name of names) await db.collection(name).drop(); // also drops outdated indexes
  for (const f of listFiles(uploadsDir)) fs.unlinkSync(path.join(uploadsDir, f));
};

const restore = async (db, dir) => {
  const source = path.join(dir, 'collections');
  if (!fs.existsSync(source)) throw new Error(`No backup found in ${dir}`);
  await wipe(db, await userCollections(db));
  for (const file of fs.readdirSync(source)) {
    const docs = fs.readFileSync(path.join(source, file), 'utf8').split('\n').filter(Boolean).map((l) => EJSON.parse(l, { relaxed: false }));
    for (let i = 0; i < docs.length; i += 1000) await db.collection(path.basename(file, '.jsonl')).insertMany(docs.slice(i, i + 1000));
  }
  fs.cpSync(path.join(dir, 'uploads'), uploadsDir, { recursive: true });
};

// ---- Seed --------------------------------------------------------------------

const saveFile = (folder, ext, contents) => {
  const name = `${crypto.randomUUID()}.${ext}`;
  fs.mkdirSync(path.join(uploadsDir, folder), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, folder, name), contents);
  return { file_path: path.join(uploadsDir, folder, name), file_url: `/uploads/${folder}/${name}` };
};

const seed = async () => {
  const people = {};
  const password = await bcrypt.hash(demo.DEMO_PASSWORD, 10);
  // Every point a student has is an entry here. Totals are added up from it at the
  // end, so profile, leaderboard and progress can never disagree.
  const ledger = [];
  const earn = (student, points, date) => ledger.push({ student, points, date });

  demo.USERS.forEach((u, i) => {
    people[u.key] = {
      user_id: id('user'), email: u.email, name: u.name, role: u.role, password, bio: u.bio || '',
      institution: u.institution || 'EduHive Demo College', subject_specialty: u.subject_specialty || '',
      ...(u.subjects ? { subjects: u.subjects } : {}),
      ...(u.wants_to_teach ? { teacher_request: { status: 'PENDING', subjects: u.wants_to_teach, requested_at: daysAgo(1) } } : {}),
      picture: `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(u.name)}`,
      points: 0, tier: u.role === 'STUDENT' ? 'BRONZE' : null, created_at: daysAgo(70 - i), updated_at: daysAgo(70 - i)
    };
  });
  const students = demo.USERS.filter((u) => u.role === 'STUDENT').map((u) => u.key);

  const courses = {}; const lessons = {}; const contents = []; const enrollments = [];
  const clip = fs.readFileSync(path.join(here, 'demo-assets', 'demo-lecture.mp4'));
  for (const c of demo.COURSES) {
    const teacher = people[c.teacher];
    courses[c.key] = {
      course_id: id('course'), title: c.title, description: c.description, category: c.category, status: c.status,
      thumbnail: `https://picsum.photos/seed/eduhive-${c.key}/640/360`, instructor_id: teacher.user_id, instructor_name: teacher.name,
      enrolled_students: c.students.length, created_at: daysAgo(c.createdDaysAgo), updated_at: daysAgo(c.createdDaysAgo)
    };
    c.students.forEach((s, i) => enrollments.push({
      course_id: courses[c.key].course_id, user_id: people[s].user_id, enrolled_at: daysAgo(c.createdDaysAgo - 1, i * 7)
    }));
    lessons[c.key] = c.lessons.map((l, order) => {
      const file = l.video ? saveFile('videos', 'mp4', clip) : l.pdf ? saveFile('pdfs', 'pdf', makePdf(...l.pdf)) : saveFile('markdown', 'md', l.body);
      const doc = {
        content_id: id('content'), course_id: courses[c.key].course_id, title: l.title, description: l.description, type: l.type, ...file,
        ...(l.video ? { duration: 8 } : {}), order, status: c.status === 'APPROVED' ? 'APPROVED' : 'PENDING', uploaded_by: teacher.user_id, created_at: daysAgo(c.createdDaysAgo, -order)
      };
      contents.push(doc);
      return doc;
    });
  }

  const progress = Object.fromEntries(students.map((s) => [s, {
    user_id: people[s].user_id, content_completed: [], quiz_attempts: [], notes_created: 0, live_sessions_attended: 0,
    total_study_time: 0, streak_days: 0, badges: [], created_at: people[s].created_at
  }]));
  const activeDays = Object.fromEntries(students.map((s) => [s, []]));

  for (const [student, list] of Object.entries(demo.COMPLETIONS)) {
    for (const [course, count, lastDaysAgo] of list) {
      lessons[course].slice(0, count).forEach((lesson, i) => {
        const date = daysAgo(lastDaysAgo + (count - 1 - i), 45);
        const minutes = 15 + i * 5;
        progress[student].content_completed.push({ content_id: lesson.content_id, completed_at: date, time_spent: minutes });
        progress[student].total_study_time += minutes;
        activeDays[student].push(date);
        earn(student, POINTS.CONTENT_COMPLETE, date);
      });
    }
  }
  demo.BONUS.forEach((b) => earn(b.student, b.points, daysAgo(b.daysAgo)));

  const notes = []; const shares = [];
  for (const n of demo.NOTES) {
    const owner = people[n.user];
    const note = {
      note_id: id('note'), user_id: owner.user_id, user_name: owner.name, title: n.title, content: n.content, tags: n.tags, version: 1,
      course_id: courses[n.course].course_id, is_public: n.is_public, file_type: 'TEXT', created_at: daysAgo(n.daysAgo, 20), updated_at: daysAgo(n.daysAgo, 20)
    };
    notes.push(note);
    if (owner.role === 'STUDENT') {
      progress[n.user].notes_created += 1;
      activeDays[n.user].push(note.created_at);
      earn(n.user, POINTS.NOTE_CREATED, note.created_at);
    }
    for (const [who, permission_level] of n.share || []) {
      shares.push({ note_id: note.note_id, owner_id: owner.user_id, shared_with: people[who].user_id, shared_with_name: people[who].name, permission_level, created_at: note.created_at, updated_at: note.created_at });
    }
  }

  const polls = demo.POLLS.map((p) => {
    const author = people[p.by];
    const created = daysAgo(p.daysAgo, 180);
    const options = p.options.map((text) => ({ option_id: id('opt'), text, votes: 0 }));
    const voters = Object.entries(p.votes).map(([student, choice], i) => {
      const voted_at = new Date(created.getTime() + (i + 1) * 9 * 60_000);
      options[choice].votes += 1;
      earn(student, POINTS.POLL_VOTE, voted_at);
      return { user_id: people[student].user_id, option_id: options[choice].option_id, voted_at };
    });
    return {
      poll_id: id('poll'), question: p.question, options, voters, created_by: author.user_id, created_by_name: author.name, created_by_role: author.role,
      poll_type: author.role === 'STUDENT' ? 'STUDENT' : 'TEACHER', course_id: p.course ? courses[p.course].course_id : null,
      is_active: !p.closed, closed_at: p.closed ? new Date(created.getTime() + 2 * DAY) : undefined, expires_at: null, created_at: created
    };
  });

  const attendee = (key, joined_at) => ({ user_id: people[key].user_id, name: people[key].name, role: people[key].role, joined_at });
  const lectureStart = daysAgo(2, 60);
  const lectureStudents = ['liam', 'zoe', 'sara'];
  lectureStudents.forEach((s, i) => {
    progress[s].live_sessions_attended += 1;
    activeDays[s].push(lectureStart);
    earn(s, 10, new Date(lectureStart.getTime() + i * 60_000));
  });
  const live = (host, extra) => ({ session_id: id('live'), host_id: people[host].user_id, host_name: people[host].name, host_role: people[host].role, attendees: [], ...extra });
  const lecture = live('ava', {
    title: 'DSA lecture: binary search trees', room_type: 'CLASSROOM', course_id: courses.dsa.course_id, status: 'ENDED', created_at: lectureStart,
    ended_at: new Date(lectureStart.getTime() + 50 * 60_000), attendees: ['ava', ...lectureStudents].map((k, i) => attendee(k, new Date(lectureStart.getTime() + i * 60_000)))
  });
  const sessions = [
    lecture,
    live('neha', { title: 'Office hours: web development', room_type: 'CLASSROOM', course_id: courses.webdev.course_id, status: 'ACTIVE', created_at: daysAgo(0, 30) }),
    live('marcus', { title: 'Calculus: chain rule workshop', room_type: 'CLASSROOM', course_id: courses.calculus.course_id, status: 'SCHEDULED', scheduled_for: new Date(START + 2 * DAY), created_at: daysAgo(1) }),
    live('zoe', { title: 'Evening study room', room_type: 'STUDY_ROOM', course_id: null, status: 'ACTIVE', created_at: daysAgo(0, 15) })
  ];
  const chat = demo.LECTURE_CHAT.map(([who, message], i) => ({
    session_id: lecture.session_id, session_type: 'video', user_id: people[who].user_id, user_name: people[who].name, user_picture: people[who].picture,
    message, created_at: new Date(lectureStart.getTime() + (5 + i * 2) * 60_000)
  }));

  const groups = demo.GROUPS.map((g) => {
    const owner = people[g.members[0]];
    const created = daysAgo(g.daysAgo);
    const group = {
      group_id: id('group'), name: g.name, description: g.description, subject: g.subject, creator_id: owner.user_id, creator_name: owner.name, invite_code: newInviteCode(),
      members: g.members.map((k, i) => ({ user_id: people[k].user_id, user_name: people[k].name, joined_at: new Date(created.getTime() + i * 3_600_000) })), created_at: created, updated_at: daysAgo(1)
    };
    g.chat.forEach(([who, message], i) => chat.push({
      session_id: group.group_id, session_type: 'group', user_id: people[who].user_id, user_name: people[who].name, user_picture: people[who].picture,
      message, created_at: daysAgo(1, 60 - i * 4)
    }));
    if (g.planned) {
      sessions.push(live(g.planned.by, {
        title: g.planned.title, room_type: 'STUDY_ROOM', group_id: group.group_id, group_name: g.name, status: 'SCHEDULED',
        scheduled_for: new Date(START + g.planned.inDays * DAY), created_at: daysAgo(0, 50)
      }));
    }
    if (g.note) {
      const author = people[g.note.by];
      const at = daysAgo(1, 40);
      notes.push({
        note_id: id('note'), user_id: author.user_id, user_name: author.name, title: g.note.title, content: g.note.content, tags: g.note.tags, version: 1,
        course_id: null, group_id: group.group_id, is_public: false, file_type: 'TEXT', created_at: at, updated_at: at
      });
      progress[g.note.by].notes_created += 1;
      activeDays[g.note.by].push(at);
      earn(g.note.by, POINTS.NOTE_CREATED, at);
    }
    return group;
  });

  // A real drawing: the tree from DSA lesson 2.
  const nodes = [[8, 600, 90], [3, 400, 230], [10, 800, 230], [1, 290, 370], [6, 510, 370], [14, 910, 370]];
  const pos = Object.fromEntries(nodes.map(([k, x, y]) => [k, { x, y }]));
  const strokes = [
    { tool: 'text', color: '#2563EB', lineWidth: 5, start: { x: 60, y: 60 }, text: 'Insert 8, 3, 10, 1, 6, 14' },
    ...[[8, 3], [8, 10], [3, 1], [3, 6], [10, 14]].map(([a, b]) => ({
      tool: 'line', color: '#111318', lineWidth: 3, start: { x: pos[a].x, y: pos[a].y + 34 }, end: { x: pos[b].x, y: pos[b].y - 34 }
    })),
    ...nodes.flatMap(([k, x, y]) => [
      { tool: 'circle', color: '#2563EB', lineWidth: 3, start: { x, y }, end: { x: x + 34, y } },
      { tool: 'text', color: '#111318', lineWidth: 4, start: { x: x - (k > 9 ? 12 : 6), y: y + 7 }, text: String(k) }
    ])
  ].map((s, i) => ({ id: `demo_${i}`, ...s }));
  const boards = [{
    session_id: id('wb'), name: 'Binary search tree example', created_by: people.ava.user_id, creator_name: people.ava.name, course_id: courses.dsa.course_id,
    participants: [['ava', true], ['liam', true], ['zoe', false]].map(([k, can_draw]) => ({ user_id: people[k].user_id, name: people[k].name, can_draw, joined_at: lectureStart })),
    is_active: true, actions: strokes, actions_updated_at: lectureStart, created_at: lectureStart
  }, {
    session_id: id('wb'), name: 'Tree rotation cases', created_by: people.aarav.user_id, creator_name: people.aarav.name, course_id: null, group_id: groups[0].group_id,
    participants: [{ user_id: people.aarav.user_id, name: people.aarav.name, can_draw: true, joined_at: daysAgo(1) }],
    is_active: true, actions: strokes.map((s) => ({ ...s, id: `g_${s.id}` })), actions_updated_at: daysAgo(1), created_at: daysAgo(1)
  }];

  const aiSession = `chat_${people.liam.user_id}_demo`;
  const aiChat = demo.AI_CHAT.map(([role, content], i) => ({ session_id: aiSession, user_id: people.liam.user_id, role, content, created_at: daysAgo(6, 60 - i) }));
  const summaryText = '## Core summary\nA binary search tree keeps smaller keys on the left and larger keys on the right.\n\n## Key facts\n- In-order traversal visits keys in sorted order.\n- Operations cost O(h), where h is the height.\n- A balanced tree has height about log2(n).\n- Sorted input produces a chain with height n.';
  const summaries = [{ user_id: people.zoe.user_id, title: 'Binary search trees', source_name: 'Pasted Text', mode: 'quick_revision', summary: summaryText, original_length: 900, created_at: daysAgo(3) }];

  // ---- Totals, derived from the ledger ----
  const now = new Date(START);
  const leaderboard = [];
  for (const s of students) {
    const mine = ledger.filter((e) => e.student === s);
    const sum = (test) => mine.filter(test).reduce((n, e) => n + e.points, 0);
    const total = sum(() => true);
    people[s].points = total;
    people[s].tier = total >= 5000 ? 'PLATINUM' : total >= 2000 ? 'GOLD' : total >= 500 ? 'SILVER' : 'BRONZE';
    leaderboard.push({
      user_id: people[s].user_id, name: people[s].name, picture: people[s].picture, tier: people[s].tier, points: total,
      weekly_points: sum((e) => isoWeek(e.date) === isoWeek(now)), monthly_points: sum((e) => isoMonth(e.date) === isoMonth(now)), last_updated: now
    });
    // Streak: consecutive UTC days ending at the latest activity.
    const days = [...new Set(activeDays[s].map((d) => Math.floor(d / DAY)))].sort((a, b) => b - a);
    let streak = days.length ? 1 : 0;
    while (days[streak] === days[0] - streak && streak < days.length) streak += 1;
    progress[s].streak_days = streak;
    progress[s].last_activity = activeDays[s].length ? new Date(Math.max(...activeDays[s])) : undefined;
    evaluateBadges(progress[s]);
  }
  for (const [points, rank] of [['points', 'overall_rank'], ['weekly_points', 'weekly_rank'], ['monthly_points', 'monthly_rank']]) {
    [...leaderboard].sort((a, b) => b[points] - a[points]).forEach((e, i) => { e[rank] = i + 1; });
  }

  // insertMany skips the password hook on purpose: the hash is already made.
  await User.insertMany(Object.values(people));
  await Course.insertMany(Object.values(courses));
  await Content.insertMany(contents);
  await Enrollment.insertMany(enrollments);
  await StudyGroup.insertMany(groups);
  await StudyNote.insertMany(notes);
  await NoteCollaboration.insertMany(shares);
  await Poll.insertMany(polls);
  await LiveSession.insertMany(sessions);
  await SessionChat.insertMany(chat);
  await WhiteboardSession.insertMany(boards);
  await ChatMessage.insertMany(aiChat);
  await SavedSummary.insertMany(summaries);
  await UserProgress.insertMany(Object.values(progress));
  await LeaderboardEntry.insertMany(leaderboard);
  await JobState.insertMany([{ _id: 'leaderboard-weekly', period: isoWeek(now) }, { _id: 'leaderboard-monthly', period: isoMonth(now) }]);
};

// ---- Verify ------------------------------------------------------------------

/** Read everything back and check that it is consistent. Returns a list of problems. */
export const verifyIntegrity = async () => {
  const [users, courses, contents, enrollments, polls, notes, shares, progress, board, sessions, chat, groups] = await Promise.all(
    [User, Course, Content, Enrollment, Poll, StudyNote, NoteCollaboration, UserProgress, LeaderboardEntry, LiveSession, SessionChat, StudyGroup].map((M) => M.find().lean())
  );
  const problems = [];
  const check = (ok, message) => { if (!ok) problems.push(message); };
  const userById = new Map(users.map((u) => [u.user_id, u]));
  const courseIds = new Set(courses.map((c) => c.course_id));
  const enrolled = new Set(enrollments.map((e) => `${e.course_id}|${e.user_id}`));
  const contentById = new Map(contents.map((c) => [c.content_id, c]));

  for (const c of courses) {
    check(userById.get(c.instructor_id)?.role === 'TEACHER', `course "${c.title}" has no valid teacher`);
    check(c.enrolled_students === enrollments.filter((e) => e.course_id === c.course_id).length, `course "${c.title}" enrollment count is wrong`);
  }
  for (const e of enrollments) check(courseIds.has(e.course_id) && userById.get(e.user_id)?.role === 'STUDENT', 'dangling enrollment');
  for (const c of contents) check(courseIds.has(c.course_id) && fs.existsSync(path.join(uploadsDir, c.file_url.slice('/uploads/'.length))), `lesson "${c.title}" has no course or file`);
  for (const p of polls) {
    for (const o of p.options) check(o.votes === p.voters.filter((v) => v.option_id === o.option_id).length, `poll "${p.question}" vote count is wrong`);
    if (p.course_id) for (const v of p.voters) check(enrolled.has(`${p.course_id}|${v.user_id}`), `poll "${p.question}" has a vote from a student outside the course`);
  }
  for (const p of progress) {
    check(new Set(p.content_completed.map((c) => c.content_id)).size === p.content_completed.length, 'a lesson was completed twice');
    for (const c of p.content_completed) check(enrolled.has(`${contentById.get(c.content_id)?.course_id}|${p.user_id}`), 'progress in a course the student is not enrolled in');
    check(p.notes_created === notes.filter((n) => n.user_id === p.user_id).length, 'note count is wrong');
  }
  for (const s of shares) check(notes.some((n) => n.note_id === s.note_id) && userById.has(s.shared_with), 'dangling note share');
  for (const m of chat) check((sessions.some((s) => s.session_id === m.session_id) || groups.some((g) => g.group_id === m.session_id && g.members.some((x) => x.user_id === m.user_id))) && userById.has(m.user_id), 'dangling chat message');
  for (const g of groups) check(g.members.length <= 8 && g.members.some((m) => m.user_id === g.creator_id) && g.members.every((m) => userById.get(m.user_id)?.role === 'STUDENT'), `study group "${g.name}" has wrong members`);
  for (const c of courses) {
    const { subjects } = userById.get(c.instructor_id) || {};
    check(!subjects?.length || subjects.includes(c.category), `course "${c.title}" is outside its teacher's subjects`);
  }
  for (const b of board) {
    check(userById.get(b.user_id)?.points === b.points, `points differ between profile and leaderboard for ${b.name}`);
    check(b.weekly_points <= b.points && b.monthly_points <= b.points, `period points exceed the total for ${b.name}`);
  }
  return [...new Set(problems)];
};

// ---- Command -----------------------------------------------------------------

const main = async () => {
  const restoreDir = argAfter('--restore');
  const confirm = argAfter('--confirm');
  await connectDatabase();
  const { db } = mongoose.connection;
  const name = db.databaseName;
  const names = await userCollections(db);

  console.log(`\nDatabase: ${name}\nServer:   ${mongoose.connection.host}\nUploads:  ${uploadsDir}\n`);
  let total = 0;
  for (const n of names) {
    const count = await db.collection(n).countDocuments();
    total += count;
    console.log(`  ${n.padEnd(24)} ${count}`);
  }
  console.log(`\n  ${total} documents in ${names.length} collections, ${listFiles(uploadsDir).length} uploaded files\n`);

  if (confirm !== name) {
    console.log(confirm ? `"${confirm}" is not the name of this database. Nothing was changed.` : 'Preview only. Nothing was changed.');
    console.log(`To ${restoreDir ? 'REPLACE everything listed above with the backup' : 'back up, then PERMANENTLY DELETE everything listed above and load demo data'}, run:\n`);
    console.log(restoreDir ? `  npm run seed:restore -- "${restoreDir}" --confirm ${name}\n` : `  npm run seed -- --confirm ${name}\n`);
    return;
  }

  // Finish creating indexes before dropping collections: the two would collide.
  await Promise.all(Object.values(mongoose.models).map((M) => M.init().catch(() => {})));

  console.log('Backing up...');
  const dir = await backup(db, await userCollections(db));
  console.log(`  saved to ${dir}`);

  if (restoreDir) {
    console.log('Restoring...');
    await restore(db, path.resolve(restoreDir));
    await Promise.all(Object.values(mongoose.models).map((M) => M.createIndexes()));
    console.log('Restore complete.');
    return;
  }

  console.log('Deleting old data...');
  await wipe(db, await userCollections(db));
  await Promise.all(Object.values(mongoose.models).map((M) => M.createIndexes()));
  console.log('Loading demo data...');
  await seed();

  const problems = await verifyIntegrity();
  if (problems.length) throw new Error(`Integrity check failed:\n  - ${problems.join('\n  - ')}\nYour old data is safe in ${dir}`);
  console.log('Integrity check passed.\n');
  console.log(`Demo accounts (password for all: ${demo.DEMO_PASSWORD})`);
  for (const u of demo.USERS) console.log(`  ${u.role.padEnd(8)} ${u.email}`);
  console.log(`\nAnyone who was signed in must sign in again.\nTo undo: npm run seed:restore -- "${dir}" --confirm ${name}\n`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((err) => { console.error('\nFailed:', err.message); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
}

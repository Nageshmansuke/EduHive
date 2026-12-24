import crypto from 'crypto';
import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';

/** A group fits in one call: video is a mesh, which works for up to 8 people. */
export const MAX_GROUP_MEMBERS = 8;

// No 0/O or 1/I/L, so a code can be read out loud or copied by hand.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newInviteCode = () => Array.from({ length: 8 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');

const studyGroupSchema = new mongoose.Schema({
  group_id: { type: String, default: () => `group_${uuidv4().replace(/-/g, '').slice(0, 14)}`, unique: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  subject: { type: String, default: 'General' },
  creator_id: { type: String, required: true },
  creator_name: String,
  members: [{
    _id: false,
    user_id: String,
    user_name: String,
    joined_at: { type: Date, default: () => new Date() }
  }],
  // Whoever has the code can join, so only members ever see it.
  invite_code: { type: String, default: newInviteCode },
  created_at: { type: Date, default: () => new Date() },
  updated_at: { type: Date, default: () => new Date() }
});

studyGroupSchema.index({ invite_code: 1 }, { unique: true, partialFilterExpression: { invite_code: { $type: 'string' } } });
studyGroupSchema.index({ 'members.user_id': 1 });

const StudyGroup = mongoose.model('StudyGroup', studyGroupSchema);
export default StudyGroup;

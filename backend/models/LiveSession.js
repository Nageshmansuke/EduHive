import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';

const liveSessionSchema = new mongoose.Schema({
  session_id: {
    type: String,
    default: () => `live_${uuidv4().replace(/-/g, '').substring(0, 10)}`,
    unique: true
  },
  title: {
    type: String,
    required: true
  },
  description: {
    type: String,
    default: ''
  },
  room_type: {
    type: String,
    enum: ['CLASSROOM', 'STUDY_ROOM'],
    required: true
  },
  course_id: {
    type: String,
    default: null
  },
  host_id: {
    type: String,
    required: true,
    index: true
  },
  host_name: String,
  host_role: String,
  status: {
    type: String,
    enum: ['SCHEDULED', 'ACTIVE', 'ENDED'],
    default: 'ACTIVE'
  },
  scheduled_for: Date,
  // First time the host or a teacher entered. Kept here, not only in room state,
  // so students can get back in after a server restart.
  started_at: Date,
  attendees: [{
    user_id: String,
    name: String,
    role: String,
    joined_at: Date
  }],
  created_at: {
    type: Date,
    default: () => new Date()
  },
  ended_at: Date
});

liveSessionSchema.index({ status: 1, created_at: -1 });
liveSessionSchema.index({ course_id: 1, status: 1, created_at: -1 });
liveSessionSchema.index({ room_type: 1, status: 1, created_at: -1 });

const LiveSession = mongoose.model('LiveSession', liveSessionSchema);
export default LiveSession;


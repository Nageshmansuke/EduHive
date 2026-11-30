import mongoose from 'mongoose';

const pollSchema = new mongoose.Schema({
  poll_id: {
    type: String,
    default: () => `poll_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    unique: true
  },
  question: {
    type: String,
    required: true
  },
  options: [{
    option_id: String,
    text: String,
    votes: { type: Number, default: 0 }
  }],
  created_by: {
    type: String,
    required: true
  },
  created_by_name: String,
  created_by_role: {
    type: String,
    enum: ['STUDENT', 'TEACHER', 'ADMIN'],
    default: 'STUDENT'
  },
  poll_type: {
    type: String,
    enum: ['TEACHER', 'STUDENT'],
    default: 'STUDENT'
  },
  course_id: String,
  duration_minutes: Number,
  expires_at: Date,
  is_active: {
    type: Boolean,
    default: true
  },
  voters: [{
    user_id: String,
    option_id: String,
    voted_at: Date
  }],
  created_at: {
    type: Date,
    default: () => new Date()
  },
  closed_at: Date
});

pollSchema.index({ poll_type: 1, created_at: -1 });
pollSchema.index({ is_active: 1, created_at: -1 });
pollSchema.index({ course_id: 1, created_at: -1 });
pollSchema.index({ created_at: -1 });

const Poll = mongoose.model('Poll', pollSchema);
export default Poll;

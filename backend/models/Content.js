import mongoose from 'mongoose';

const contentSchema = new mongoose.Schema({
  content_id: {
    type: String,
    default: () => `content_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    unique: true
  },
  course_id: {
    type: String,
    required: true
  },
  title: {
    type: String,
    required: true
  },
  description: String,
  type: {
    type: String,
    enum: ['VIDEO', 'PDF', 'MARKDOWN'],
    required: true
  },
  file_path: {
    type: String,
    required: true
  },
  file_url: String,
  duration: Number,
  order: {
    type: Number,
    default: 0
  },
  status: {
    type: String,
    enum: ['PENDING', 'APPROVED', 'REJECTED'],
    default: 'PENDING'
  },
  uploaded_by: {
    type: String,
    required: true
  },
  created_at: {
    type: Date,
    default: () => new Date()
  }
});

contentSchema.index({ course_id: 1, status: 1, order: 1, created_at: 1 });

const Content = mongoose.model('Content', contentSchema);
export default Content;

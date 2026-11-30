import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';

const savedSummarySchema = new mongoose.Schema({
  summary_id: {
    type: String,
    default: () => `sum_${uuidv4().replace(/-/g, '').substring(0, 12)}`,
    unique: true
  },
  user_id: {
    type: String,
    required: true
  },
  title: {
    type: String,
    required: true
  },
  source_name: {
    type: String,
    default: 'Text Input'
  },
  mode: {
    type: String,
    enum: ['detailed', 'short_notes', 'quick_revision', 'important_questions', 'topic_breakdown'],
    default: 'quick_revision'
  },
  summary: {
    type: String,
    required: true
  },
  page_count: Number,
  original_length: Number,
  created_at: {
    type: Date,
    default: () => new Date()
  }
});

savedSummarySchema.index({ user_id: 1, created_at: -1 });

const SavedSummary = mongoose.model('SavedSummary', savedSummarySchema);
export default SavedSummary;


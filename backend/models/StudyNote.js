import mongoose from 'mongoose';

const studyNoteSchema = new mongoose.Schema({
  note_id: {
    type: String,
    default: () => `note_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    unique: true
  },
  user_id: {
    type: String,
    required: true
  },
  user_name: String,
  title: {
    type: String,
    required: true
  },
  content: {
    type: String,
    default: ''
  },
  course_id: String,
  group_id: { type: String, default: null }, // members of this study group can read and edit it
  tags: [String],
  is_public: {
    type: Boolean,
    default: false
  },
  // Incremented on every edit; used to detect two people editing the same copy.
  version: { type: Number, default: 1 },
  file_path: String,
  file_url: String,
  file_type: {
    type: String,
    enum: ['TEXT', 'PDF', 'MARKDOWN', null],
    default: 'TEXT'
  },
  created_at: {
    type: Date,
    default: () => new Date()
  },
  updated_at: {
    type: Date,
    default: () => new Date()
  }
});

studyNoteSchema.index({ user_id: 1, updated_at: -1 });
studyNoteSchema.index({ user_id: 1, created_at: -1 });
studyNoteSchema.index({ is_public: 1, updated_at: -1 });
studyNoteSchema.index({ course_id: 1, updated_at: -1 });
studyNoteSchema.index({ group_id: 1, updated_at: -1 });

const StudyNote = mongoose.model('StudyNote', studyNoteSchema);
export default StudyNote;

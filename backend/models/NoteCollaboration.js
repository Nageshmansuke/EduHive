import mongoose from 'mongoose';

const noteCollaborationSchema = new mongoose.Schema({
  collaboration_id: {
    type: String,
    default: () => `collab_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    unique: true
  },
  note_id: {
    type: String,
    required: true
  },
  owner_id: {
    type: String,
    required: true
  },
  shared_with: {
    type: String,
    required: true
  },
  shared_with_name: String,
  permission_level: {
    type: String,
    enum: ['VIEW', 'EDIT', 'COMMENT'],
    default: 'VIEW'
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

noteCollaborationSchema.index({ note_id: 1, shared_with: 1 }, { unique: true });
noteCollaborationSchema.index({ shared_with: 1, created_at: -1 });

const NoteCollaboration = mongoose.model('NoteCollaboration', noteCollaborationSchema);
export default NoteCollaboration;

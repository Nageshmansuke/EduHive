import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';

const auditLogSchema = new mongoose.Schema({
  log_id: {
    type: String,
    default: () => `log_${uuidv4().replace(/-/g, '').substring(0, 12)}`,
    unique: true
  },
  actor_id: {
    type: String,
    required: true,
    index: true
  },
  actor_name: String,
  actor_role: String,
  action: {
    type: String,
    required: true,
    index: true
  },
  target_type: {
    type: String,
    required: true
  },
  target_id: {
    type: String,
    required: true
  },
  details: {
    type: mongoose.Schema.Types.Mixed,
    default: {}
  },
  created_at: {
    type: Date,
    default: () => new Date(),
    index: true
  }
});

const AuditLog = mongoose.model('AuditLog', auditLogSchema);
export default AuditLog;


import mongoose from 'mongoose';

/** Summaries keyed by a SHA-256 of (kind, options, exact content). The source document is not stored. */
const aiCacheSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: mongoose.Schema.Types.Mixed, required: true },
  expires_at: { type: Date, required: true }
});

aiCacheSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('AiCache', aiCacheSchema);

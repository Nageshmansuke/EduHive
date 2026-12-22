import mongoose from 'mongoose';

/** One document per user per UTC day: enforces the daily quota and records token spend. */
const aiUsageSchema = new mongoose.Schema({
  user_id: { type: String, required: true },
  day: { type: String, required: true }, // YYYY-MM-DD
  requests: { type: Number, default: 0 },
  input_tokens: { type: Number, default: 0 },
  output_tokens: { type: Number, default: 0 },
  cache_hits: { type: Number, default: 0 },
  expires_at: { type: Date, required: true }
});

aiUsageSchema.index({ user_id: 1, day: 1 }, { unique: true });
aiUsageSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('AiUsage', aiUsageSchema);

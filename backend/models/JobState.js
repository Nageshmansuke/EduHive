import mongoose from 'mongoose';

/** Remembers the last period each scheduled job ran for, so exactly one instance runs it. */
const jobStateSchema = new mongoose.Schema({
  _id: String,
  period: { type: String, required: true },
  ran_at: { type: Date, default: () => new Date() }
});

export default mongoose.model('JobState', jobStateSchema);

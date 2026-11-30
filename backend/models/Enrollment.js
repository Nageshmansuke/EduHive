import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';

const enrollmentSchema = new mongoose.Schema({
  enrollment_id: {
    type: String,
    default: () => `enr_${uuidv4().replace(/-/g, '').substring(0, 12)}`,
    unique: true
  },
  course_id: {
    type: String,
    required: true
  },
  user_id: {
    type: String,
    required: true
  },
  enrolled_at: {
    type: Date,
    default: () => new Date()
  }
});

enrollmentSchema.index({ course_id: 1, user_id: 1 }, { unique: true });
enrollmentSchema.index({ user_id: 1, enrolled_at: -1 });

const Enrollment = mongoose.model('Enrollment', enrollmentSchema);
export default Enrollment;


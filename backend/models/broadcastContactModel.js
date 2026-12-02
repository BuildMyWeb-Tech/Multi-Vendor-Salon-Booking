import mongoose from 'mongoose';

const broadcastContactSchema = new mongoose.Schema(
  {
    shopId: { type: String, required: true, index: true },
    name:   { type: String, default: '' },
    phone:  { type: String, required: true },
    source: { type: String, enum: ['manual', 'import'], default: 'manual' },
  },
  { timestamps: true }
);

// Unique per salon+phone so duplicates are blocked at the DB level
broadcastContactSchema.index({ shopId: 1, phone: 1 }, { unique: true });

const broadcastContactModel =
  mongoose.models.broadcastContact ||
  mongoose.model('broadcastContact', broadcastContactSchema);

export default broadcastContactModel;

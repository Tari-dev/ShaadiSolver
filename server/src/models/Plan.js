const mongoose = require('mongoose');

const assignmentSchema = new mongoose.Schema(
  {
    guestId: { type: mongoose.Schema.Types.ObjectId, ref: 'Guest', required: true },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', required: true },
  },
  { _id: false },
);

const violationSchema = new mongoose.Schema(
  {
    code: { type: String, required: true },
    message: { type: String, required: true },
    penalty: { type: Number, default: 0 },
    guestIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Guest' }],
    tableIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Table' }],
    ruleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Rule' },
    householdId: { type: mongoose.Schema.Types.ObjectId, ref: 'Household' },
  },
  { _id: false },
);

const planSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    assignments: { type: [assignmentSchema], default: [] },
    score: { type: Number, default: 0 },
    violations: { type: [violationSchema], default: [] },
    trigger: { type: String, enum: ['solve', 'rsvp'], default: 'solve' },
    seed: { type: Number, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  {
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

planSchema.index({ eventId: 1, createdAt: -1 });

module.exports = mongoose.model('Plan', planSchema);

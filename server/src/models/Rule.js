const mongoose = require('mongoose');

const ruleSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    type: { type: String, enum: ['apart', 'together'], required: true },
    guestIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Guest' }],
      required: true,
      validate: {
        validator: (ids) => Array.isArray(ids) && ids.length >= 2,
        message: 'A rule needs at least two guests.',
      },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

module.exports = mongoose.model('Rule', ruleSchema);

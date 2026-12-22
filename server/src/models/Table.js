const mongoose = require('mongoose');

const tableSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
    capacity: { type: Number, required: true, min: 1, max: 2000 },
    zone: { type: String, enum: ['warm', 'neutral', 'draughty'], default: 'neutral' },
    accessible: { type: Boolean, default: false },
    position: {
      x: { type: Number, default: 0 },
      y: { type: Number, default: 0 },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

tableSchema.index({ eventId: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Table', tableSchema);

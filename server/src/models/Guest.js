const mongoose = require('mongoose');

const guestSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    householdId: { type: mongoose.Schema.Types.ObjectId, ref: 'Household', required: true },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    ageGroup: { type: String, enum: ['child', 'adult', 'senior'], required: true },
    needs: {
      type: [{ type: String, enum: ['wheelchair', 'mobility'] }],
      default: [],
    },
    seatUnits: { type: Number, enum: [1, 2], default: 1 },
    tableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Table', default: null },
    locked: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

guestSchema.index({ eventId: 1, tableId: 1 });
guestSchema.index({ eventId: 1, householdId: 1 });

// Seat units are always derived from needs. A wheelchair user reserves two units:
// one for the chair and one for a seat.
guestSchema.pre('validate', function syncSeatUnits(next) {
  this.seatUnits = Array.isArray(this.needs) && this.needs.includes('wheelchair') ? 2 : 1;
  next();
});

module.exports = mongoose.model('Guest', guestSchema);

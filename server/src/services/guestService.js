const Guest = require('../models/Guest');
const Household = require('../models/Household');
const Table = require('../models/Table');
const Rule = require('../models/Rule');
const ApiError = require('../utils/ApiError');
const { requireEvent } = require('./eventService');
const { loadEventData, toSolverProblem } = require('./problemService');
const { normalizeProblem, buildHardState, moveViolations } = require('../solver/constraints');

function seatUnitsFor(needs) {
  return Array.isArray(needs) && needs.includes('wheelchair') ? 2 : 1;
}

async function listGuests(eventId) {
  await requireEvent(eventId);
  const [guests, households] = await Promise.all([
    Guest.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean(),
    Household.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean(),
  ]);
  return { guests, households };
}

async function listHouseholds(eventId) {
  await requireEvent(eventId);
  return Household.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean();
}

async function resolveHouseholdForCreate(eventId, data) {
  if (data.householdId) {
    const household = await Household.findOne({ _id: data.householdId, eventId });
    if (!household) throw new ApiError(404, 'HOUSEHOLD_NOT_FOUND', 'Household not found for this event.');
    return household;
  }

  const name = data.householdName;
  const existing = await Household.findOne({ eventId, name });
  if (existing) {
    if (data.rsvpStatus && data.rsvpStatus !== existing.rsvpStatus) {
      throw new ApiError(
        409,
        'HOUSEHOLD_STATUS_CONFLICT',
        `A household named "${existing.name}" already exists with RSVP status "${existing.rsvpStatus}". Select it from the list or choose another name.`,
        { householdId: String(existing._id), rsvpStatus: existing.rsvpStatus },
      );
    }
    return existing;
  }

  const rsvpStatus = data.rsvpStatus || 'confirmed';
  return Household.create({
    eventId,
    name,
    rsvpStatus,
    rsvpAt: rsvpStatus === 'pending' ? null : new Date(),
  });
}

async function createGuest(eventId, data) {
  await requireEvent(eventId);
  const household = await resolveHouseholdForCreate(eventId, data);
  const guest = await Guest.create({
    eventId,
    householdId: household._id,
    name: data.name,
    ageGroup: data.ageGroup,
    needs: data.needs,
    seatUnits: seatUnitsFor(data.needs),
    tableId: null,
    locked: false,
  });
  return guest.toJSON();
}

async function updateGuest(guestId, data) {
  const guest = await Guest.findById(guestId);
  if (!guest) throw new ApiError(404, 'GUEST_NOT_FOUND', 'Guest not found.');
  const eventId = guest.eventId;

  if (data.householdId && data.householdId !== String(guest.householdId)) {
    const household = await Household.findOne({ _id: data.householdId, eventId });
    if (!household) throw new ApiError(404, 'HOUSEHOLD_NOT_FOUND', 'Household not found for this event.');
    guest.householdId = household._id;
  }

  const nextName = data.name ?? guest.name;
  const nextAgeGroup = data.ageGroup ?? guest.ageGroup;
  const nextNeeds = data.needs ?? guest.needs;
  const nextLocked = data.locked ?? guest.locked;
  const nextSeatUnits = seatUnitsFor(nextNeeds);

  if (nextLocked && !guest.tableId) {
    throw new ApiError(422, 'GUEST_NOT_SEATED', `Seat ${guest.name} before locking them.`, {
      guestId: String(guest._id),
    });
  }

  if (guest.tableId) {
    const table = await Table.findOne({ _id: guest.tableId, eventId }).lean();
    if (!table) {
      throw new ApiError(422, 'TABLE_NOT_FOUND', `${guest.name}'s table no longer exists. Unseat the guest before editing them.`);
    }
    if (nextNeeds.includes('wheelchair') && !table.accessible) {
      throw new ApiError(
        422,
        'INACCESSIBLE_TABLE',
        `${nextName} uses a wheelchair, so ${table.name} is not suitable because it is not accessible. Move them to an accessible table first.`,
        { guestId: String(guest._id), tableId: String(table._id) },
      );
    }
    const others = await Guest.find({
      eventId,
      tableId: table._id,
      _id: { $ne: guest._id },
    })
      .select('seatUnits')
      .lean();
    const occupancy = others.reduce((total, item) => total + (item.seatUnits || 1), 0) + nextSeatUnits;
    if (occupancy > table.capacity) {
      throw new ApiError(
        422,
        'CAPACITY_EXCEEDED',
        `${table.name} would need ${occupancy} seat units for this change, above its capacity of ${table.capacity}.`,
        { tableId: String(table._id), occupancy, capacity: table.capacity },
      );
    }
  }

  guest.name = nextName;
  guest.ageGroup = nextAgeGroup;
  guest.needs = nextNeeds;
  guest.seatUnits = nextSeatUnits;
  guest.locked = nextLocked;
  await guest.save();
  return guest.toJSON();
}

async function deleteGuest(guestId) {
  const guest = await Guest.findById(guestId);
  if (!guest) throw new ApiError(404, 'GUEST_NOT_FOUND', 'Guest not found.');
  const eventId = guest.eventId;
  const householdId = guest.householdId;

  await guest.deleteOne();
  await Rule.updateMany({ eventId, guestIds: guest._id }, { $pull: { guestIds: guest._id } });
  await Rule.deleteMany({ eventId, 'guestIds.1': { $exists: false } });

  const remaining = await Guest.countDocuments({ eventId, householdId });
  if (remaining === 0) await Household.deleteOne({ _id: householdId, eventId });

  return { deletedId: String(guest._id) };
}

/**
 * Manual move from the seating board. Hard constraints reject the move; soft
 * constraints are allowed and reported. Locked guests must be unlocked first.
 */
async function seatGuest(guestId, { tableId }) {
  const guest = await Guest.findById(guestId).lean();
  if (!guest) throw new ApiError(404, 'GUEST_NOT_FOUND', 'Guest not found.');
  const eventId = String(guest.eventId);
  const currentTableId = guest.tableId ? String(guest.tableId) : null;
  const nextTableId = tableId ?? null;

  if (guest.locked && nextTableId !== currentTableId) {
    throw new ApiError(
      422,
      'GUEST_LOCKED',
      `${guest.name} is locked. Unlock them before moving them.`,
      { guestId: String(guest._id) },
    );
  }

  if (nextTableId) {
    const household = await Household.findOne({ _id: guest.householdId, eventId }).lean();
    if (!household || household.rsvpStatus !== 'confirmed') {
      throw new ApiError(
        422,
        'HOUSEHOLD_NOT_CONFIRMED',
        'Only guests from confirmed households can be seated. Record the household RSVP first.',
        { guestId: String(guest._id) },
      );
    }
    const table = await Table.findOne({ _id: nextTableId, eventId }).lean();
    if (!table) throw new ApiError(404, 'TABLE_NOT_FOUND', 'Table not found for this event.');
  }

  const data = await loadEventData(eventId);
  const problem = normalizeProblem(toSolverProblem(data));
  const currentAssignment = new Map(problem.guests.map((item) => [item.id, item.tableId]));
  const hard = buildHardState(problem, currentAssignment);
  const violations = moveViolations(hard, [{ guestId: String(guest._id), toTableId: nextTableId }]);

  if (violations.length > 0) {
    throw new ApiError(422, 'HARD_CONSTRAINT', violations[0].message, { violations });
  }

  if (currentTableId !== nextTableId) {
    await Guest.updateOne({ _id: guest._id, eventId }, { $set: { tableId: nextTableId } });
  }

  // Lazy require avoids a module cycle: planService never needs guestService.
  const planService = require('./planService');
  const plan = await planService.getCurrentPlan(eventId);
  const brokenRules = plan.violations.filter(
    (violation) =>
      ['TOGETHER_RULE_BROKEN', 'HOUSEHOLD_SPLIT'].includes(violation.code) &&
      (violation.guestIds || []).includes(String(guest._id)),
  );

  return {
    guest: plan.guests.find((item) => item._id === String(guest._id)) || null,
    brokenRules,
    violations: plan.violations,
    plan,
  };
}

module.exports = {
  listGuests,
  listHouseholds,
  createGuest,
  updateGuest,
  deleteGuest,
  seatGuest,
};

const Table = require('../models/Table');
const Household = require('../models/Household');
const Guest = require('../models/Guest');
const Rule = require('../models/Rule');

/**
 * Loads every planning document for an event. Results are sorted so solver
 * output is stable across requests.
 */
async function loadEventData(eventId) {
  const [tables, households, guests, rules] = await Promise.all([
    Table.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean(),
    Household.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean(),
    Guest.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean(),
    Rule.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean(),
  ]);
  return { tables, households, guests, rules };
}

/**
 * Converts Mongoose lean documents into the plain string-id snapshot expected
 * by the solver. seatUnits is derived from needs rather than trusted from the
 * database, keeping the solver correct even for hand-written test fixtures.
 */
function toSolverProblem(data) {
  return {
    tables: data.tables.map((table) => ({
      id: String(table._id),
      name: table.name,
      capacity: table.capacity,
      zone: table.zone,
      accessible: Boolean(table.accessible),
      position: table.position || { x: 0, y: 0 },
    })),
    households: data.households.map((household) => ({
      id: String(household._id),
      name: household.name,
      rsvpStatus: household.rsvpStatus,
      rsvpAt: household.rsvpAt || null,
    })),
    guests: data.guests.map((guest) => {
      const needs = Array.isArray(guest.needs) ? guest.needs : [];
      return {
        id: String(guest._id),
        householdId: String(guest.householdId),
        name: guest.name,
        ageGroup: guest.ageGroup,
        needs,
        seatUnits: needs.includes('wheelchair') ? 2 : 1,
        tableId: guest.tableId ? String(guest.tableId) : null,
        locked: Boolean(guest.locked),
      };
    }),
    rules: data.rules.map((rule) => ({
      id: String(rule._id),
      type: rule.type,
      guestIds: (rule.guestIds || []).map(String),
    })),
  };
}

module.exports = { loadEventData, toSolverProblem };

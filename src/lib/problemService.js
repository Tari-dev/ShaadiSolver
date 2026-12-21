import { query } from './db.js';
import { guestDto, householdDto, ruleDto, tableDto } from './dtos.js';

/**
 * Loads every planning row for an event. Results are sorted so solver output
 * is stable across requests.
 */
export async function loadEventData(eventId) {
  const [tables, households, guests, rules] = await Promise.all([
    query('select * from public.tables where event_id = $1 order by created_at asc, id asc', [eventId]),
    query('select * from public.households where event_id = $1 order by created_at asc, id asc', [eventId]),
    query('select * from public.guests where event_id = $1 order by created_at asc, id asc', [eventId]),
    query('select * from public.rules where event_id = $1 order by created_at asc, id asc', [eventId]),
  ]);
  return {
    tables: tables.rows.map(tableDto),
    households: households.rows.map(householdDto),
    guests: guests.rows.map(guestDto),
    rules: rules.rows.map(ruleDto),
  };
}

/**
 * Converts DTOs into the plain string-id snapshot expected by the solver.
 * seatUnits is derived from needs rather than trusted from the database,
 * keeping the solver correct even for hand-written fixtures.
 */
export function toSolverProblem(data) {
  return {
    tables: data.tables.map((table) => ({
      id: String(table._id ?? table.id),
      name: table.name,
      capacity: table.capacity,
      zone: table.zone,
      accessible: Boolean(table.accessible),
      position: table.position || { x: 0, y: 0 },
    })),
    households: data.households.map((household) => ({
      id: String(household._id ?? household.id),
      name: household.name,
      rsvpStatus: household.rsvpStatus,
      rsvpAt: household.rsvpAt || null,
    })),
    guests: data.guests.map((guest) => {
      const needs = Array.isArray(guest.needs) ? guest.needs : [];
      return {
        id: String(guest._id ?? guest.id),
        householdId: String(guest.householdId ?? guest.household_id),
        name: guest.name,
        ageGroup: guest.ageGroup,
        needs,
        seatUnits: needs.includes('wheelchair') ? 2 : 1,
        tableId: guest.tableId ? String(guest.tableId) : null,
        locked: Boolean(guest.locked),
      };
    }),
    rules: data.rules.map((rule) => ({
      id: String(rule._id ?? rule.id),
      type: rule.type,
      guestIds: (rule.guestIds || rule.guest_ids || []).map(String),
    })),
  };
}

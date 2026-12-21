import { query, withTransaction } from '../db.js';
import { guestDto, householdDto } from '../dtos.js';
import { ApiError } from '../errors.js';
import { requireEvent } from './eventService.js';
import { loadEventData, toSolverProblem } from '../problemService.js';
import { buildHardState, moveViolations, normalizeProblem } from '../solver/index.js';
import { getCurrentPlan } from './planService.js';

function seatUnitsFor(needs) {
  return Array.isArray(needs) && needs.includes('wheelchair') ? 2 : 1;
}

export async function listGuests(eventId) {
  await requireEvent(eventId);
  const [guests, households] = await Promise.all([
    query('select * from public.guests where event_id = $1 order by created_at asc, id asc', [eventId]),
    query('select * from public.households where event_id = $1 order by created_at asc, id asc', [eventId]),
  ]);
  return {
    guests: guests.rows.map(guestDto),
    households: households.rows.map(householdDto),
  };
}

export async function listHouseholds(eventId) {
  await requireEvent(eventId);
  const { rows } = await query(
    'select * from public.households where event_id = $1 order by created_at asc, id asc',
    [eventId],
  );
  return rows.map(householdDto);
}

async function resolveHouseholdForCreate(eventId, data) {
  if (data.householdId) {
    const { rows } = await query(
      'select * from public.households where id = $1 and event_id = $2',
      [data.householdId, eventId],
    );
    if (!rows[0]) throw new ApiError(404, 'HOUSEHOLD_NOT_FOUND', 'Household not found for this event.');
    return householdDto(rows[0]);
  }

  const name = data.householdName;
  const existing = await query(
    'select * from public.households where event_id = $1 and name = $2',
    [eventId, name],
  );
  if (existing.rows[0]) {
    const household = householdDto(existing.rows[0]);
    if (data.rsvpStatus && data.rsvpStatus !== household.rsvpStatus) {
      throw new ApiError(
        409,
        'HOUSEHOLD_STATUS_CONFLICT',
        `A household named "${household.name}" already exists with RSVP status "${household.rsvpStatus}". Select it from the list or choose another name.`,
        { householdId: String(household._id), rsvpStatus: household.rsvpStatus },
      );
    }
    return household;
  }

  const rsvpStatus = data.rsvpStatus || 'confirmed';
  const { rows } = await query(
    `insert into public.households (event_id, name, rsvp_status, rsvp_at)
     values ($1, $2, $3, $4)
     returning *`,
    [eventId, name, rsvpStatus, rsvpStatus === 'pending' ? null : new Date()],
  );
  return householdDto(rows[0]);
}

export async function createGuest(eventId, data) {
  await requireEvent(eventId);
  const household = await resolveHouseholdForCreate(eventId, data);
  const { rows } = await query(
    `insert into public.guests (event_id, household_id, name, age_group, needs, seat_units, table_id, locked)
     values ($1, $2, $3, $4, $5, $6, null, false)
     returning *`,
    [eventId, household._id, data.name, data.ageGroup, data.needs, seatUnitsFor(data.needs)],
  );
  return guestDto(rows[0]);
}

async function findGuest(guestId) {
  const { rows } = await query('select * from public.guests where id = $1', [guestId]);
  if (!rows[0]) throw new ApiError(404, 'GUEST_NOT_FOUND', 'Guest not found.');
  return guestDto(rows[0]);
}

export async function updateGuest(guestId, data) {
  const guest = await findGuest(guestId);
  const eventId = guest.eventId;
  let nextHouseholdId = guest.householdId;

  if (data.householdId && data.householdId !== String(guest.householdId)) {
    const { rows } = await query(
      'select id from public.households where id = $1 and event_id = $2',
      [data.householdId, eventId],
    );
    if (!rows[0]) throw new ApiError(404, 'HOUSEHOLD_NOT_FOUND', 'Household not found for this event.');
    nextHouseholdId = rows[0].id;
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
    const tableResult = await query(
      'select * from public.tables where id = $1 and event_id = $2',
      [guest.tableId, eventId],
    );
    const table = tableResult.rows[0];
    if (!table) {
      throw new ApiError(422, 'TABLE_NOT_FOUND', `${guest.name}'s table no longer exists. Unseat the guest before editing them.`);
    }
    if (nextNeeds.includes('wheelchair') && !table.accessible) {
      throw new ApiError(
        422,
        'INACCESSIBLE_TABLE',
        `${nextName} uses a wheelchair, so ${table.name} is not suitable because it is not accessible. Move them to an accessible table first.`,
        { guestId: String(guest._id), tableId: String(table.id) },
      );
    }
    const occupancyResult = await query(
      'select coalesce(sum(seat_units), 0)::int as occupancy from public.guests where event_id = $1 and table_id = $2 and id <> $3',
      [eventId, guest.tableId, guest._id],
    );
    const occupancy = occupancyResult.rows[0].occupancy + nextSeatUnits;
    if (occupancy > table.capacity) {
      throw new ApiError(
        422,
        'CAPACITY_EXCEEDED',
        `${table.name} would need ${occupancy} seat units for this change, above its capacity of ${table.capacity}.`,
        { tableId: String(table.id), occupancy, capacity: table.capacity },
      );
    }
  }

  const { rows } = await query(
    `update public.guests
     set household_id = $2, name = $3, age_group = $4, needs = $5, seat_units = $6, locked = $7, updated_at = now()
     where id = $1
     returning *`,
    [guestId, nextHouseholdId, nextName, nextAgeGroup, nextNeeds, nextSeatUnits, nextLocked],
  );
  return guestDto(rows[0]);
}

export async function deleteGuest(guestId) {
  return withTransaction(async (client) => {
    const found = await client.query('select * from public.guests where id = $1', [guestId]);
    const row = found.rows[0];
    if (!row) throw new ApiError(404, 'GUEST_NOT_FOUND', 'Guest not found.');

    await client.query('delete from public.guests where id = $1', [row.id]);
    // A rule that would drop below two guests is removed outright; the check
    // constraint forbids storing a one-guest rule even briefly, so delete first.
    await client.query(
      'delete from public.rules where event_id = $2 and $1::uuid = any(guest_ids) and cardinality(guest_ids) <= 2',
      [row.id, row.event_id],
    );
    await client.query(
      'update public.rules set guest_ids = array_remove(guest_ids, $1::uuid) where event_id = $2 and $1::uuid = any(guest_ids)',
      [row.id, row.event_id],
    );

    const remaining = await client.query(
      'select count(*)::int as count from public.guests where event_id = $1 and household_id = $2',
      [row.event_id, row.household_id],
    );
    if (remaining.rows[0].count === 0) {
      await client.query('delete from public.households where id = $1 and event_id = $2', [
        row.household_id,
        row.event_id,
      ]);
    }
    return { deletedId: String(row.id) };
  });
}

/**
 * Manual move from the seating board. Hard constraints reject the move; soft
 * constraints are allowed and reported. Locked guests must be unlocked first.
 */
export async function seatGuest(guestId, { tableId }) {
  const guest = await findGuest(guestId);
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
    const householdResult = await query(
      'select * from public.households where id = $1 and event_id = $2',
      [guest.householdId, eventId],
    );
    const household = householdResult.rows[0];
    if (!household || household.rsvp_status !== 'confirmed') {
      throw new ApiError(
        422,
        'HOUSEHOLD_NOT_CONFIRMED',
        'Only guests from confirmed households can be seated. Record the household RSVP first.',
        { guestId: String(guest._id) },
      );
    }
    const tableResult = await query(
      'select id from public.tables where id = $1 and event_id = $2',
      [nextTableId, eventId],
    );
    if (!tableResult.rows[0]) {
      throw new ApiError(404, 'TABLE_NOT_FOUND', 'Table not found for this event.');
    }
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
    await query(
      'update public.guests set table_id = $2, updated_at = now() where id = $1 and event_id = $3',
      [guest._id, nextTableId, eventId],
    );
  }

  const plan = await getCurrentPlan(eventId);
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

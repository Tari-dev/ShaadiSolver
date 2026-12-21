import { randomUUID } from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { ApiError } from '../errors.js';
import { requireEvent } from './eventService.js';
import { loadEventData, toSolverProblem } from '../problemService.js';
import {
  solve,
  repair,
  normalizeProblem,
  buildScoreState,
  buildViolations,
  roundScore,
  byId,
} from '../solver/index.js';

function seatUnitsFor(needs) {
  return Array.isArray(needs) && needs.includes('wheelchair') ? 2 : 1;
}

function assignmentMapFromProblem(problem) {
  return new Map(problem.guests.map((guest) => [guest.id, guest.tableId]));
}

/** Applies solver output to Guest.tableId and clears any inactive household seats. */
async function persistAssignments(eventId, data, normalized, assignment) {
  const activeIds = new Set(normalized.guests.map((guest) => guest.id));
  const pairs = [...assignment.entries()].filter(([guestId]) => activeIds.has(guestId));
  const inactiveIds = data.guests
    .map((guest) => String(guest._id))
    .filter((guestId) => !activeIds.has(guestId));

  if (pairs.length === 0 && inactiveIds.length === 0) return;

  await withTransaction(async (client) => {
    if (pairs.length > 0) {
      const guestIds = pairs.map(([guestId]) => guestId);
      const tableIds = pairs.map(([, tableId]) => tableId ?? null);
      await client.query(
        `update public.guests as g
         set table_id = v.table_id,
             locked = case when v.table_id is null then false else g.locked end,
             updated_at = now()
         from unnest($2::uuid[], $3::uuid[]) as v(guest_id, table_id)
         where g.id = v.guest_id and g.event_id = $1`,
        [eventId, guestIds, tableIds],
      );
    }
    if (inactiveIds.length > 0) {
      await client.query(
        'update public.guests set table_id = null, locked = false, updated_at = now() where event_id = $1 and id = any($2::uuid[])',
        [eventId, inactiveIds],
      );
    }
  });
}

function snapshotViolations(violations) {
  return violations.map((violation) => {
    const doc = {
      code: violation.code,
      message: violation.message,
      penalty: violation.penalty,
    };
    if (violation.guestIds && violation.guestIds.length) doc.guestIds = violation.guestIds;
    if (violation.tableIds && violation.tableIds.length) doc.tableIds = violation.tableIds;
    if (violation.ruleId) doc.ruleId = violation.ruleId;
    if (violation.householdId) doc.householdId = violation.householdId;
    return doc;
  });
}

export async function savePlanSnapshot(eventId, result, { trigger, seed = null, assignmentPairs = null }) {
  const assignments = assignmentPairs
    ? assignmentPairs
    : (result.assignments || []).map((assignment) => ({ guestId: assignment.guestId, tableId: assignment.tableId }));
  const stored = assignments
    .filter((assignment) => assignment.tableId)
    .map((assignment) => ({ guestId: assignment.guestId, tableId: assignment.tableId }));
  const { rows } = await query(
    `insert into public.plans (event_id, assignments, score, violations, trigger_type, seed)
     values ($1, $2::jsonb, $3, $4::jsonb, $5, $6)
     returning *`,
    [
      eventId,
      JSON.stringify(stored),
      roundScore(result.rawScore ?? result.score),
      JSON.stringify(snapshotViolations(result.violations || [])),
      trigger,
      seed,
    ],
  );
  return rows[0];
}

function compareGuests(a, b) {
  const householdOrder = byId(a.householdName, b.householdName);
  if (householdOrder !== 0) return householdOrder;
  return byId(a.name, b.name);
}

/**
 * Current board: table occupancy, guests, score and violations computed from
 * the live Guest.tableId values. Plan snapshots supply provenance (timestamp
 * and id) but never override the live seats.
 */
export async function getCurrentPlan(eventId) {
  const [event, data, latestResult] = await Promise.all([
    requireEvent(eventId),
    loadEventData(eventId),
    query('select * from public.plans where event_id = $1 order by created_at desc, id desc limit 1', [eventId]),
  ]);
  const latestSnapshot = latestResult.rows[0] || null;

  const solverProblem = toSolverProblem(data);
  const normalized = normalizeProblem(solverProblem);
  const assignment = assignmentMapFromProblem(normalized);
  const state = buildScoreState(normalized, assignment);
  const anySeated = normalized.guests.some((guest) => assignment.get(guest.id));
  const hasSnapshot = Boolean(latestSnapshot);

  let violations = buildViolations(normalized, state);
  let score = roundScore(state.score);
  if (!hasSnapshot && !anySeated) {
    violations = [];
    score = 0;
  }

  const positionByTable = new Map(data.tables.map((table) => [String(table._id), table.position || { x: 0, y: 0 }]));
  const householdById = new Map(data.households.map((household) => [String(household._id), household]));
  const activeGuestIds = new Set(normalized.guests.map((guest) => guest.id));

  const tableDtos = normalized.tables.map((table) => ({
    _id: table.id,
    id: table.id,
    name: table.name,
    capacity: table.capacity,
    zone: table.zone,
    accessible: table.accessible,
    position: positionByTable.get(table.id) || { x: 0, y: 0 },
    seatUnitsUsed: 0,
    guestIds: [],
    guests: [],
  }));
  const tableDtoById = new Map(tableDtos.map((table) => [table._id, table]));

  const guestDtos = data.guests.map((guest) => {
    const guestId = String(guest._id);
    const household = householdById.get(String(guest.householdId));
    const needs = Array.isArray(guest.needs) ? guest.needs : [];
    const seatUnits = seatUnitsFor(needs);
    const isActive = activeGuestIds.has(guestId);
    const tableId = isActive ? assignment.get(guestId) ?? null : null;
    return {
      _id: guestId,
      id: guestId,
      name: guest.name,
      ageGroup: guest.ageGroup,
      needs,
      seatUnits,
      tableId,
      locked: isActive ? Boolean(guest.locked) : false,
      householdId: String(guest.householdId),
      householdName: household?.name || 'Household',
      householdRsvpStatus: household?.rsvpStatus || 'confirmed',
      active: isActive,
      seatUnitsReserved: isActive,
    };
  });

  for (const dto of guestDtos) {
    if (!dto.active || !dto.tableId) continue;
    const table = tableDtoById.get(dto.tableId);
    if (!table) continue;
    table.guestIds.push(dto._id);
    table.guests.push(dto);
    table.seatUnitsUsed += dto.seatUnits;
  }
  for (const table of tableDtos) table.guests.sort(compareGuests);

  const activeGuests = guestDtos.filter((guest) => guest.active);
  const pendingHouseholds = data.households
    .filter((household) => household.rsvpStatus === 'pending')
    .map((household) => {
      const members = guestDtos.filter((guest) => guest.householdId === String(household._id));
      return {
        _id: String(household._id),
        name: household.name,
        rsvpStatus: household.rsvpStatus,
        rsvpAt: household.rsvpAt || null,
        guestCount: members.length,
        guestNames: members.map((guest) => guest.name),
        seatUnits: members.reduce((total, guest) => total + guest.seatUnits, 0),
      };
    });

  const stats = {
    totalGuests: guestDtos.length,
    activeGuests: activeGuests.length,
    seatedGuests: activeGuests.filter((guest) => guest.tableId).length,
    unseatedGuests: activeGuests.filter((guest) => !guest.tableId).length,
    pendingGuests: guestDtos.filter((guest) => guest.householdRsvpStatus === 'pending').length,
    declinedGuests: guestDtos.filter((guest) => guest.householdRsvpStatus === 'declined').length,
    lockedGuests: activeGuests.filter((guest) => guest.locked).length,
    totalSeatUnits: activeGuests.reduce((total, guest) => total + guest.seatUnits, 0),
    seatedSeatUnits: state.totalUnits,
    totalCapacity: normalized.tables.reduce((total, table) => total + table.capacity, 0),
    totalTables: normalized.tables.length,
  };

  return {
    event: { _id: String(event._id), id: String(event._id), name: event.name, date: event.date },
    score,
    violations,
    tables: tableDtos,
    guests: guestDtos,
    pendingHouseholds,
    stats,
    hasSnapshot,
    snapshotId: latestSnapshot ? String(latestSnapshot.id) : null,
    lastSolvedAt: latestSnapshot ? latestSnapshot.created_at : null,
  };
}

export async function runSolve(eventId, { seed } = {}) {
  await requireEvent(eventId);
  const data = await loadEventData(eventId);
  const solverProblem = toSolverProblem(data);
  const normalized = normalizeProblem(solverProblem);
  const resolvedSeed = seed === undefined ? 1 : seed;

  const result = solve(solverProblem, { seed: resolvedSeed, maxIterations: 2500 });
  if (!result.feasible) {
    throw new ApiError(422, 'INFEASIBLE', result.reason, { reason: result.reason });
  }

  const assignment = new Map(result.assignments.map((item) => [item.guestId, item.tableId]));
  await persistAssignments(eventId, data, normalized, assignment);
  await savePlanSnapshot(eventId, result, { trigger: 'solve', seed: result.seed });

  const plan = await getCurrentPlan(eventId);
  return {
    ...plan,
    solve: {
      seed: result.seed,
      iterations: result.iterations,
      accepted: result.accepted,
      stats: result.stats,
    },
  };
}

/**
 * Late RSVP. Either confirms an existing pending household or creates a brand
 * new confirmed household, then runs bounded repair. Nothing is persisted
 * unless a feasible placement exists.
 */
export async function recordLateRsvp(eventId, payload) {
  await requireEvent(eventId);
  const data = await loadEventData(eventId);
  const now = new Date();
  let householdId;
  let householdName;
  let newGuestDocs = [];

  if (payload.householdId) {
    const existing = data.households.find((household) => String(household._id) === payload.householdId);
    if (!existing) throw new ApiError(404, 'HOUSEHOLD_NOT_FOUND', 'Household not found for this event.');
    if (existing.rsvpStatus === 'confirmed') {
      throw new ApiError(409, 'RSVP_ALREADY_CONFIRMED', `The ${existing.name} household is already confirmed.`, {
        householdId: String(existing._id),
      });
    }
    if (existing.rsvpStatus === 'declined') {
      throw new ApiError(422, 'RSVP_DECLINED', `The ${existing.name} household was marked as declined. Add them as a new household RSVP instead.`, {
        householdId: String(existing._id),
      });
    }
    householdId = String(existing._id);
    householdName = existing.name;
    data.households = data.households.map((household) =>
      String(household._id) === householdId
        ? { ...household, rsvpStatus: 'confirmed', rsvpAt: now }
        : household,
    );
  } else {
    const normalizedName = payload.householdName.trim().toLowerCase();
    const existing = data.households.find((household) => household.name.trim().toLowerCase() === normalizedName);
    if (existing) {
      throw new ApiError(
        409,
        'HOUSEHOLD_EXISTS',
        `A household named "${existing.name}" already exists for this event.`,
        {
          householdId: String(existing._id),
          rsvpStatus: existing.rsvpStatus,
          hint:
            existing.rsvpStatus === 'pending'
              ? 'Select it as an existing pending household to record the RSVP.'
              : 'Choose another name or add the guests to the existing household.',
        },
      );
    }

    householdId = randomUUID();
    householdName = payload.householdName.trim();
    data.households.push({
      _id: householdId,
      eventId,
      name: householdName,
      rsvpStatus: 'confirmed',
      rsvpAt: now,
    });
    newGuestDocs = payload.guests.map((guest) => {
      const needs = guest.needs || [];
      return {
        _id: randomUUID(),
        eventId,
        householdId,
        name: guest.name,
        ageGroup: guest.ageGroup,
        needs,
        seatUnits: seatUnitsFor(needs),
        tableId: null,
        locked: false,
      };
    });
    data.guests.push(...newGuestDocs);
  }

  const newcomerGuests = data.guests.filter((guest) => String(guest.householdId) === householdId);
  if (newcomerGuests.length === 0) {
    throw new ApiError(422, 'EMPTY_HOUSEHOLD', `The ${householdName} household has no guests to place. Add at least one guest first.`, {
      householdId,
    });
  }

  const solverProblem = toSolverProblem(data);
  const normalized = normalizeProblem(solverProblem);
  const currentAssignment = assignmentMapFromProblem(normalized);
  const result = repair(solverProblem, currentAssignment, householdId);

  if (!result.feasible) {
    throw new ApiError(422, 'RSVP_INFEASIBLE', result.reason, {
      reason: result.reason,
      suggestion: result.suggestion || null,
      ...(result.details || {}),
    });
  }

  await withTransaction(async (client) => {
    if (payload.householdId) {
      await client.query(
        'update public.households set rsvp_status = $2, rsvp_at = $3, updated_at = now() where id = $1 and event_id = $4',
        [householdId, 'confirmed', now, eventId],
      );
    } else {
      await client.query(
        `insert into public.households (id, event_id, name, rsvp_status, rsvp_at)
         values ($1, $2, $3, $4, $5)`,
        [householdId, eventId, householdName, 'confirmed', now],
      );
      for (const guest of newGuestDocs) {
        await client.query(
          `insert into public.guests (id, event_id, household_id, name, age_group, needs, seat_units, table_id, locked)
           values ($1, $2, $3, $4, $5, $6, $7, null, false)`,
          [guest._id, eventId, householdId, guest.name, guest.ageGroup, guest.needs, guest.seatUnits],
        );
      }
    }
  });

  await persistAssignments(eventId, data, normalized, result.assignment);
  const assignmentPairs = [...result.assignment.entries()].map(([guestId, tableId]) => ({ guestId, tableId }));
  await savePlanSnapshot(eventId, result, { trigger: 'rsvp', assignmentPairs });

  const plan = await getCurrentPlan(eventId);
  const tableNameById = new Map(plan.tables.map((table) => [table._id, table.name]));
  const householdNameById = new Map(data.households.map((household) => [String(household._id), household.name]));

  return {
    household: {
      _id: householdId,
      name: householdName,
      rsvpStatus: 'confirmed',
      rsvpAt: now,
      guestCount: newcomerGuests.length,
    },
    placement: result.placement,
    placedGuests: result.placement.map((placement) => {
      const guest = plan.guests.find((item) => item._id === placement.guestId);
      return {
        guestId: placement.guestId,
        name: guest?.name || 'Guest',
        tableId: placement.tableId,
        tableName: tableNameById.get(placement.tableId) || 'Table',
      };
    }),
    movedGuests: result.movedGuests.map((moved) => ({
      ...moved,
      fromTableName: moved.fromTableId ? tableNameById.get(moved.fromTableId) || null : null,
      toTableName: tableNameById.get(moved.toTableId) || null,
    })),
    relocatedHouseholds: result.relocatedHouseholds.map((entry) => ({
      ...entry,
      householdName: householdNameById.get(entry.householdId) || 'Household',
    })),
    unitsMoved: result.unitsMoved,
    zeroMoves: result.zeroMoves,
    cost: roundScore(result.cost),
    penaltyDelta: roundScore(result.penaltyDelta),
    previousScore: roundScore(result.previousScore),
    score: plan.score,
    violations: plan.violations,
    plan,
  };
}

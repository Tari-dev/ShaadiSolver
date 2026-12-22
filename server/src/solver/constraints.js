/**
 * Pure constraint helpers. No database, HTTP or clock access lives here.
 * A guest is identified by a string id; a table by a string id.
 */

const ZONES = ['warm', 'neutral', 'draughty'];
const AGE_GROUPS = ['child', 'adult', 'senior'];
const NEEDS = ['wheelchair', 'mobility'];

function rawId(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (value._id != null) return String(value._id);
  return String(value);
}

function byId(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function roundScore(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function seatUnitsForNeeds(needs) {
  return Array.isArray(needs) && needs.includes('wheelchair') ? 2 : 1;
}

/**
 * Turns a loose problem snapshot into the canonical shape the solver uses.
 * Only guests from confirmed households are active. Rules are active only when
 * every guest they mention is active, so a pending household cannot create
 * phantom violations.
 */
function normalizeProblem(input = {}) {
  const rawTables = Array.isArray(input.tables) ? input.tables : [];
  const rawHouseholds = Array.isArray(input.households) ? input.households : [];
  const rawGuests = Array.isArray(input.guests) ? input.guests : [];
  const rawRules = Array.isArray(input.rules) ? input.rules : [];

  const tables = rawTables.map((table) => ({
    id: rawId(table.id ?? table._id),
    name: String(table.name ?? 'Table'),
    capacity: Number(table.capacity) || 0,
    zone: ZONES.includes(table.zone) ? table.zone : 'neutral',
    accessible: Boolean(table.accessible),
  }));
  const tableById = new Map(tables.map((table) => [table.id, table]));

  const households = rawHouseholds.map((household) => ({
    id: rawId(household.id ?? household._id),
    name: String(household.name ?? 'Household'),
    rsvpStatus: ['pending', 'confirmed', 'declined'].includes(household.rsvpStatus)
      ? household.rsvpStatus
      : 'confirmed',
  }));
  const householdById = new Map(households.map((household) => [household.id, household]));

  const guests = rawGuests.map((guest) => {
    const needs = Array.isArray(guest.needs)
      ? [...new Set(guest.needs.filter((need) => NEEDS.includes(need)))]
      : [];
    const rawTableId = rawId(guest.tableId);
    const tableId = rawTableId && tableById.has(rawTableId) ? rawTableId : null;
    const locked = Boolean(guest.locked);
    return {
      id: rawId(guest.id ?? guest._id),
      householdId: rawId(guest.householdId),
      name: String(guest.name ?? 'Guest'),
      ageGroup: AGE_GROUPS.includes(guest.ageGroup) ? guest.ageGroup : 'adult',
      needs,
      seatUnits: seatUnitsForNeeds(needs),
      tableId,
      locked,
      lockedTableId: locked ? tableId : null,
    };
  });
  const guestById = new Map(guests.map((guest) => [guest.id, guest]));

  const activeGuests = guests.filter((guest) => {
    const household = householdById.get(guest.householdId);
    return !household || household.rsvpStatus === 'confirmed';
  });
  const activeGuestIds = new Set(activeGuests.map((guest) => guest.id));

  const rules = [];
  for (const rule of rawRules) {
    const ids = [...new Set((rule.guestIds || []).map(rawId).filter(Boolean))];
    const type = rule.type;
    if ((type === 'apart' || type === 'together') && ids.length >= 2 && ids.every((id) => activeGuestIds.has(id))) {
      rules.push({ id: rawId(rule.id ?? rule._id), type, guestIds: ids });
    }
  }

  return {
    guests: activeGuests,
    allGuests: guests,
    tables,
    households,
    activeHouseholds: households.filter((household) => household.rsvpStatus === 'confirmed'),
    rules,
    guestById,
    tableById,
    householdById,
  };
}

function emptyAssignment(problem) {
  return new Map(problem.guests.map((guest) => [guest.id, null]));
}

function makeHardState(problem) {
  const guestApart = new Map(problem.guests.map((guest) => [guest.id, []]));
  const apartRules = new Map();
  for (const rule of problem.rules) {
    if (rule.type !== 'apart') continue;
    apartRules.set(rule.id, rule);
    for (const guestId of rule.guestIds) {
      if (guestApart.has(guestId)) guestApart.get(guestId).push(rule.id);
    }
  }
  return { guestApart, apartRules };
}

/**
 * Builds the mutable-lite projection used by candidate checks. `occupancy`
 * counts seat units, never heads.
 */
function buildHardState(problem, assignment) {
  const { guestApart, apartRules } = makeHardState(problem);
  const state = {
    problem,
    assignment: new Map(),
    occupancy: new Map(problem.tables.map((table) => [table.id, 0])),
    apartCounts: new Map([...apartRules.keys()].map((ruleId) => [ruleId, new Map()])),
    guestApart,
    apartRules,
  };

  for (const guest of problem.guests) {
    const tableId = assignment.get(guest.id) ?? null;
    state.assignment.set(guest.id, tableId);
    const table = problem.tableById.get(tableId);
    if (!table) continue;
    state.occupancy.set(tableId, state.occupancy.get(tableId) + guest.seatUnits);
    for (const ruleId of guestApart.get(guest.id) || []) {
      const counts = state.apartCounts.get(ruleId);
      counts.set(tableId, (counts.get(tableId) || 0) + 1);
    }
  }
  return state;
}

function describeRule(problem, rule) {
  return rule.guestIds.map((id) => problem.guestById.get(id)?.name || id).join(' and ');
}

/**
 * Tests a set of moves against capacity, wheelchair accessibility and apart
 * rules. `moves` may target an unseated guest (from null) and does not mutate
 * the hard state. Locked guests are enforced by `checkHard`, not here, because
 * a manual override may deliberately move a guest after unlocking them.
 */
function moveViolations(hard, moves) {
  const { problem } = hard;
  const occupancyDelta = new Map();
  const apartDelta = new Map();
  const violations = [];

  for (const move of moves) {
    const guest = problem.guestById.get(move.guestId);
    if (!guest) {
      violations.push({ code: 'UNKNOWN_GUEST', message: `Unknown guest ${move.guestId}.` });
      continue;
    }
    const from = hard.assignment.get(guest.id) ?? null;
    const to = move.toTableId ?? null;
    if (from === to) continue;

    if (to !== null) {
      const target = problem.tableById.get(to);
      if (!target) {
        violations.push({
          code: 'UNKNOWN_TABLE',
          message: `Table ${to} does not exist.`,
          guestIds: [guest.id],
        });
        continue;
      }
      if (guest.needs.includes('wheelchair') && !target.accessible) {
        violations.push({
          code: 'INACCESSIBLE_TABLE',
          message: `${guest.name} uses a wheelchair, so ${target.name} is not suitable because it is not accessible.`,
          guestIds: [guest.id],
          tableIds: [to],
        });
      }
      occupancyDelta.set(to, (occupancyDelta.get(to) || 0) + guest.seatUnits);
    }
    if (from !== null && problem.tableById.has(from)) {
      occupancyDelta.set(from, (occupancyDelta.get(from) || 0) - guest.seatUnits);
    }

    for (const ruleId of hard.guestApart.get(guest.id) || []) {
      if (!apartDelta.has(ruleId)) apartDelta.set(ruleId, new Map());
      const counts = apartDelta.get(ruleId);
      if (from !== null && problem.tableById.has(from)) {
        counts.set(from, (counts.get(from) || 0) - 1);
      }
      if (to !== null) counts.set(to, (counts.get(to) || 0) + 1);
    }
  }

  for (const [tableId, delta] of occupancyDelta) {
    if (delta === 0) continue;
    const table = problem.tableById.get(tableId);
    const next = (hard.occupancy.get(tableId) || 0) + delta;
    if (next > table.capacity + 1e-9) {
      violations.push({
        code: 'CAPACITY_EXCEEDED',
        message: `${table.name} would hold ${next} seat units, above its capacity of ${table.capacity}.`,
        tableIds: [tableId],
      });
    }
  }

  for (const [ruleId, deltas] of apartDelta) {
    const rule = hard.apartRules.get(ruleId);
    const counts = hard.apartCounts.get(ruleId);
    for (const [tableId, delta] of deltas) {
      if (delta === 0) continue;
      const next = (counts.get(tableId) || 0) + delta;
      if (next > 1) {
        const table = problem.tableById.get(tableId);
        violations.push({
          code: 'APART_RULE_BROKEN',
          message: `${describeRule(problem, rule)} must sit apart, but both would be at ${table?.name || 'the same table'}.`,
          guestIds: [...rule.guestIds],
          tableIds: [tableId],
          ruleId,
        });
      }
    }
  }

  return violations;
}

function isMoveFeasible(hard, moves) {
  return moveViolations(hard, moves).length === 0;
}

/**
 * Full hard-constraint audit, useful for tests and as a final safety net.
 */
function checkHard(problem, assignment) {
  const violations = [];
  const occupancy = new Map(problem.tables.map((table) => [table.id, 0]));

  for (const guest of problem.guests) {
    const tableId = assignment.get(guest.id) ?? null;
    if (guest.locked && tableId !== guest.lockedTableId) {
      violations.push({
        code: 'LOCKED_GUEST_MOVED',
        message: `Locked guest ${guest.name} must stay at their current table.`,
        guestIds: [guest.id],
      });
    }
    if (tableId === null) continue;
    const table = problem.tableById.get(tableId);
    if (!table) {
      violations.push({
        code: 'UNKNOWN_TABLE',
        message: `${guest.name} is assigned to a table that does not exist.`,
        guestIds: [guest.id],
        tableIds: [tableId],
      });
      continue;
    }
    occupancy.set(tableId, occupancy.get(tableId) + guest.seatUnits);
    if (guest.needs.includes('wheelchair') && !table.accessible) {
      violations.push({
        code: 'INACCESSIBLE_TABLE',
        message: `${guest.name} uses a wheelchair, but ${table.name} is not accessible.`,
        guestIds: [guest.id],
        tableIds: [tableId],
      });
    }
  }

  for (const table of problem.tables) {
    const used = occupancy.get(table.id);
    if (used > table.capacity) {
      violations.push({
        code: 'CAPACITY_EXCEEDED',
        message: `${table.name} holds ${used} seat units, above its capacity of ${table.capacity}.`,
        tableIds: [table.id],
      });
    }
  }

  for (const rule of problem.rules) {
    if (rule.type !== 'apart') continue;
    const byTable = new Map();
    for (const guestId of rule.guestIds) {
      const tableId = assignment.get(guestId) ?? null;
      if (!tableId) continue;
      if (!byTable.has(tableId)) byTable.set(tableId, []);
      byTable.get(tableId).push(guestId);
    }
    for (const [tableId, guestIds] of byTable) {
      if (guestIds.length > 1) {
        const table = problem.tableById.get(tableId);
        violations.push({
          code: 'APART_RULE_BROKEN',
          message: `${guestIds.map((id) => problem.guestById.get(id)?.name || id).join(' and ')} must sit apart, but share ${table?.name || 'a table'}.`,
          guestIds,
          tableIds: [tableId],
          ruleId: rule.id,
        });
      }
    }
  }

  return violations;
}

function applyMoves(assignment, moves) {
  const next = new Map(assignment);
  for (const move of moves) next.set(move.guestId, move.toTableId ?? null);
  return next;
}

module.exports = {
  ZONES,
  AGE_GROUPS,
  NEEDS,
  rawId,
  byId,
  roundScore,
  seatUnitsForNeeds,
  normalizeProblem,
  emptyAssignment,
  buildHardState,
  moveViolations,
  isMoveFeasible,
  checkHard,
  applyMoves,
  describeRule,
};

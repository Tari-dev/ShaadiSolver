/**
 * Soft-constraint scoring. Penalties are additive and every term can be
 * recomputed from scratch or updated for a small set of moves.
 */

const { roundScore } = require('./constraints');

const PENALTIES = {
  SENIOR_DRAUGHTY: 10,
  SENIOR_NOT_WARM: 3,
  CHILD_NOT_WARM: 2,
  HOUSEHOLD_SPLIT_PER_TABLE: 8,
  TOGETHER_BROKEN: 6,
  ADULT_IN_WARM: 4,
  FILL_DEVIATION: 1,
};

function guestPenaltyForTable(guest, table) {
  if (!table) return 0;
  if (guest.ageGroup === 'senior') {
    if (table.zone === 'draughty') return PENALTIES.SENIOR_DRAUGHTY;
    if (table.zone !== 'warm') return PENALTIES.SENIOR_NOT_WARM;
    return 0;
  }
  if (guest.ageGroup === 'child') {
    return table.zone === 'warm' ? 0 : PENALTIES.CHILD_NOT_WARM;
  }
  return 0;
}

function householdPenaltyForCounts(counts) {
  return counts.size > 1 ? PENALTIES.HOUSEHOLD_SPLIT_PER_TABLE * (counts.size - 1) : 0;
}

function rulePenaltyForCounts(rule, counts) {
  let total = 0;
  for (const count of counts.values()) total += count;
  return counts.size === 1 && total === rule.guestIds.length ? 0 : PENALTIES.TOGETHER_BROKEN;
}

function increment(counts, key, delta) {
  if (!key) return;
  const next = (counts.get(key) || 0) + delta;
  if (next <= 0) counts.delete(key);
  else counts.set(key, next);
}

/**
 * Full recompute of every score term and the lookup tables needed for deltas.
 */
function buildScoreState(problem, assignment) {
  const occupancy = new Map(problem.tables.map((table) => [table.id, 0]));
  const guestRules = new Map(problem.guests.map((guest) => [guest.id, []]));
  const togetherRules = new Map();
  for (const rule of problem.rules) {
    if (rule.type !== 'together') continue;
    togetherRules.set(rule.id, rule);
    for (const guestId of rule.guestIds) {
      if (guestRules.has(guestId)) guestRules.get(guestId).push(rule.id);
    }
  }

  const householdTables = new Map();
  const ruleCounts = new Map([...togetherRules.keys()].map((ruleId) => [ruleId, new Map()]));
  let totalUnits = 0;
  let adultWarm = 0;
  let priorityUnwarm = 0;
  let guestBasePenalty = 0;

  for (const guest of problem.guests) {
    const tableId = assignment.get(guest.id) ?? null;
    const table = problem.tableById.get(tableId);
    if (table) {
      occupancy.set(tableId, occupancy.get(tableId) + guest.seatUnits);
      totalUnits += guest.seatUnits;
    }
    guestBasePenalty += guestPenaltyForTable(guest, table);

    const warm = Boolean(table && table.zone === 'warm');
    if (guest.ageGroup === 'adult') {
      if (warm) adultWarm += 1;
    } else if (!warm) {
      priorityUnwarm += 1;
    }

    if (tableId) {
      if (!householdTables.has(guest.householdId)) householdTables.set(guest.householdId, new Map());
      increment(householdTables.get(guest.householdId), tableId, 1);
      for (const ruleId of guestRules.get(guest.id) || []) {
        increment(ruleCounts.get(ruleId), tableId, 1);
      }
    }
  }

  let householdPenalty = 0;
  for (const counts of householdTables.values()) householdPenalty += householdPenaltyForCounts(counts);

  let rulePenalty = 0;
  for (const [ruleId, counts] of ruleCounts) {
    rulePenalty += rulePenaltyForCounts(togetherRules.get(ruleId), counts);
  }

  const average = problem.tables.length ? totalUnits / problem.tables.length : 0;
  let fillPenalty = 0;
  for (const table of problem.tables) fillPenalty += Math.abs(occupancy.get(table.id) - average);

  const adultPenalty = priorityUnwarm > 0 ? adultWarm * PENALTIES.ADULT_IN_WARM : 0;
  const score = guestBasePenalty + adultPenalty + householdPenalty + rulePenalty + fillPenalty;

  return {
    assignment: new Map(problem.guests.map((guest) => [guest.id, assignment.get(guest.id) ?? null])),
    occupancy,
    totalUnits,
    average,
    fillPenalty,
    guestBasePenalty,
    adultWarm,
    priorityUnwarm,
    adultPenalty,
    householdTables,
    householdPenalty,
    ruleCounts,
    rulePenalty,
    guestRules,
    togetherRules,
    score,
  };
}

/**
 * Returns the exact change in total score for a list of moves, without
 * mutating `state` or the assignment. Supports moving to and from unseated
 * (null), which is needed when a late household first joins the room.
 */
function deltaScore(problem, state, moves) {
  const occDelta = new Map();
  const householdProjections = new Map();
  const ruleProjections = new Map();

  let guestBaseDelta = 0;
  let adultWarmDelta = 0;
  let priorityUnwarmDelta = 0;
  let totalUnitsDelta = 0;

  const effective = [];
  for (const move of moves) {
    const guest = problem.guestById.get(move.guestId);
    if (!guest) throw new Error(`Unknown guest in move: ${move.guestId}`);
    const from = state.assignment.get(guest.id) ?? null;
    const to = move.toTableId ?? null;
    if (from === to) continue;
    if (to !== null && !problem.tableById.has(to)) throw new Error(`Unknown table in move: ${to}`);
    if (from !== null && !problem.tableById.has(from)) throw new Error(`Unknown source table: ${from}`);
    effective.push({ guest, from, to });
  }

  // Build projections first so repeated households/rules are initialised once.
  for (const { guest } of effective) {
    const originalHousehold = state.householdTables.get(guest.householdId) || new Map();
    if (!householdProjections.has(guest.householdId)) {
      householdProjections.set(guest.householdId, {
        counts: new Map(originalHousehold),
        oldPenalty: householdPenaltyForCounts(originalHousehold),
      });
    }
    for (const ruleId of state.guestRules.get(guest.id) || []) {
      if (!ruleProjections.has(ruleId)) {
        const rule = state.togetherRules.get(ruleId);
        const original = state.ruleCounts.get(ruleId) || new Map();
        ruleProjections.set(ruleId, {
          rule,
          counts: new Map(original),
          oldPenalty: rulePenaltyForCounts(rule, original),
        });
      }
    }
  }

  for (const { guest, from, to } of effective) {
    const fromTable = from ? problem.tableById.get(from) : null;
    const toTable = to ? problem.tableById.get(to) : null;

    guestBaseDelta += guestPenaltyForTable(guest, toTable) - guestPenaltyForTable(guest, fromTable);

    const wasWarm = Boolean(fromTable && fromTable.zone === 'warm');
    const willBeWarm = Boolean(toTable && toTable.zone === 'warm');
    if (guest.ageGroup === 'adult') {
      adultWarmDelta += (willBeWarm ? 1 : 0) - (wasWarm ? 1 : 0);
    } else {
      // An unseated senior or child still counts as "not warm", which makes
      // the adult-in-warm-seat term respond correctly to unseating.
      priorityUnwarmDelta += (willBeWarm ? 0 : 1) - (wasWarm ? 0 : 1);
    }

    const units = guest.seatUnits;
    if (from) occDelta.set(from, (occDelta.get(from) || 0) - units);
    if (to) occDelta.set(to, (occDelta.get(to) || 0) + units);
    totalUnitsDelta += (to ? units : 0) - (from ? units : 0);

    const householdProjection = householdProjections.get(guest.householdId);
    increment(householdProjection.counts, from, -1);
    increment(householdProjection.counts, to, 1);

    for (const ruleId of state.guestRules.get(guest.id) || []) {
      const ruleProjection = ruleProjections.get(ruleId);
      increment(ruleProjection.counts, from, -1);
      increment(ruleProjection.counts, to, 1);
    }
  }

  let householdDelta = 0;
  for (const projection of householdProjections.values()) {
    householdDelta += householdPenaltyForCounts(projection.counts) - projection.oldPenalty;
  }

  let ruleDelta = 0;
  for (const projection of ruleProjections.values()) {
    ruleDelta += rulePenaltyForCounts(projection.rule, projection.counts) - projection.oldPenalty;
  }

  const newAdultWarm = state.adultWarm + adultWarmDelta;
  const newPriorityUnwarm = state.priorityUnwarm + priorityUnwarmDelta;
  const newAdultPenalty = newPriorityUnwarm > 0 ? newAdultWarm * PENALTIES.ADULT_IN_WARM : 0;
  const adultDelta = newAdultPenalty - state.adultPenalty;

  let fillDelta = 0;
  if (Math.abs(totalUnitsDelta) > 1e-9) {
    const average = problem.tables.length ? (state.totalUnits + totalUnitsDelta) / problem.tables.length : 0;
    let nextFill = 0;
    for (const table of problem.tables) {
      const nextOcc = state.occupancy.get(table.id) + (occDelta.get(table.id) || 0);
      nextFill += Math.abs(nextOcc - average);
    }
    fillDelta = nextFill - state.fillPenalty;
  } else {
    for (const [tableId, delta] of occDelta) {
      if (!delta) continue;
      const before = state.occupancy.get(tableId);
      fillDelta += Math.abs(before + delta - state.average) - Math.abs(before - state.average);
    }
  }

  return guestBaseDelta + adultDelta + householdDelta + ruleDelta + fillDelta;
}

function guestName(problem, id) {
  return problem.guestById.get(id)?.name || id;
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Plain-language explanations for every soft penalty that remains.
 */
function buildViolations(problem, state) {
  const violations = [];

  for (const guest of problem.guests) {
    const tableId = state.assignment.get(guest.id) ?? null;
    const table = tableId ? problem.tableById.get(tableId) : null;
    if (!table) continue;
    if (guest.ageGroup === 'senior') {
      if (table.zone === 'draughty') {
        violations.push({
          code: 'SENIOR_DRAUGHTY',
          message: `${guest.name} is a senior seated at ${table.name}, which is in the draughty zone.`,
          penalty: PENALTIES.SENIOR_DRAUGHTY,
          guestIds: [guest.id],
          tableIds: [table.id],
        });
      } else if (table.zone !== 'warm') {
        violations.push({
          code: 'SENIOR_NOT_WARM',
          message: `${guest.name} is a senior and is not in the warm zone (${table.name} is neutral).`,
          penalty: PENALTIES.SENIOR_NOT_WARM,
          guestIds: [guest.id],
          tableIds: [table.id],
        });
      }
    } else if (guest.ageGroup === 'child' && table.zone !== 'warm') {
      violations.push({
        code: 'CHILD_NOT_WARM',
        message: `${guest.name} is a child and is not in the warm zone (${table.name} is ${table.zone}).`,
        penalty: PENALTIES.CHILD_NOT_WARM,
        guestIds: [guest.id],
        tableIds: [table.id],
      });
    }
  }

  if (state.priorityUnwarm > 0) {
    for (const guest of problem.guests) {
      if (guest.ageGroup !== 'adult') continue;
      const tableId = state.assignment.get(guest.id) ?? null;
      const table = tableId ? problem.tableById.get(tableId) : null;
      if (table && table.zone === 'warm') {
        violations.push({
          code: 'ADULT_IN_WARM',
          message: `${guest.name} is in a warm seat while ${state.priorityUnwarm} senior or child ${state.priorityUnwarm === 1 ? 'guest is' : 'guests are'} not in the warm zone.`,
          penalty: PENALTIES.ADULT_IN_WARM,
          guestIds: [guest.id],
          tableIds: [table.id],
        });
      }
    }
  }

  for (const [householdId, counts] of state.householdTables) {
    if (counts.size <= 1) continue;
    const household = problem.householdById.get(householdId);
    const householdGuests = problem.guests.filter(
      (guest) => guest.householdId === householdId && state.assignment.get(guest.id),
    );
    const extraTables = counts.size - 1;
    violations.push({
      code: 'HOUSEHOLD_SPLIT',
      message: `The ${household?.name || 'guest'} household is split across ${counts.size} tables instead of staying together.`,
      penalty: PENALTIES.HOUSEHOLD_SPLIT_PER_TABLE * extraTables,
      guestIds: householdGuests.map((guest) => guest.id),
      tableIds: [...counts.keys()],
      householdId,
    });
  }

  for (const rule of problem.rules) {
    if (rule.type !== 'together') continue;
    const counts = state.ruleCounts.get(rule.id) || new Map();
    if (rulePenaltyForCounts(rule, counts) === 0) continue;
    const names = rule.guestIds.map((id) => guestName(problem, id)).join(', ');
    const tableIds = [...counts.keys()];
    const tableNames = tableIds.map((id) => problem.tableById.get(id)?.name || id);
    violations.push({
      code: 'TOGETHER_RULE_BROKEN',
      message:
        tableIds.length === 0
          ? `${names} must sit together, but none of them is seated yet.`
          : `${names} must sit together, but they are spread across ${tableNames.join(' and ')}.`,
      penalty: PENALTIES.TOGETHER_BROKEN,
      guestIds: [...rule.guestIds],
      tableIds,
      ruleId: rule.id,
    });
  }

  for (const table of problem.tables) {
    const deviation = Math.abs(state.occupancy.get(table.id) - state.average);
    if (deviation <= 1e-9) continue;
    violations.push({
      code: 'TABLE_IMBALANCE',
      message: `${table.name} has ${state.occupancy.get(table.id)} seat units against an average of ${formatNumber(roundScore(state.average))}, a deviation of ${formatNumber(roundScore(deviation))}.`,
      penalty: deviation,
      tableIds: [table.id],
    });
  }

  return violations;
}

module.exports = {
  PENALTIES,
  guestPenaltyForTable,
  householdPenaltyForCounts,
  rulePenaltyForCounts,
  buildScoreState,
  deltaScore,
  buildViolations,
};

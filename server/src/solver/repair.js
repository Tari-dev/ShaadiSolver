/**
 * Late-RSVP repair.
 *
 * 1. Try placing the new household whole at the cheapest feasible table.
 *    If the added penalty is at most DIRECT_PENALTY_THRESHOLD, stop: zero moves.
 * 2. Otherwise look for one or two unlocked households to relocate so the
 *    newcomer fits at a table. Cost = penalty delta + MOVE_COST per relocated
 *    household, so the search prefers fewer moves.
 * 3. If nothing is feasible, return a reason and a suggestion. The rest of the
 *    room is never reshuffled wholesale.
 *
 * A "unit" here is a household: all of its members move together, and any
 * household containing a locked guest is never considered for relocation.
 */

const { byId, buildHardState, applyMoves, isMoveFeasible } = require('./constraints');
const { buildScoreState, deltaScore } = require('./score');

const DIRECT_PENALTY_THRESHOLD = 8;
const MOVE_COST = 5;

function householdDisplayName(problem, householdId) {
  return problem.householdById.get(householdId)?.name || 'newcomer';
}

function betterCandidate(candidate, best) {
  if (!candidate) return false;
  if (!best) return true;
  if (candidate.cost < best.cost - 1e-9) return true;
  if (candidate.cost > best.cost + 1e-9) return false;
  if (candidate.unitsMoved !== best.unitsMoved) return candidate.unitsMoved < best.unitsMoved;
  if (candidate.added < best.added - 1e-9) return true;
  if (candidate.added > best.added + 1e-9) return false;
  if (candidate.tableId !== best.tableId) return byId(candidate.tableId, best.tableId) < 0;
  const signature = (item) =>
    item.unitMoves
      .map((entry) => `${entry.unit.id}->${entry.toTableId}`)
      .sort()
      .join('|');
  return signature(candidate) < signature(best);
}

function buildRelocationUnits(problem, base, newcomerHouseholdId) {
  const byHousehold = new Map();
  for (const guest of problem.guests) {
    if (guest.householdId === newcomerHouseholdId) continue;
    if (!byHousehold.has(guest.householdId)) byHousehold.set(guest.householdId, []);
    byHousehold.get(guest.householdId).push(guest);
  }

  const units = [];
  for (const [householdId, members] of byHousehold) {
    if (members.some((guest) => guest.locked)) continue;
    const byTable = new Map();
    for (const guest of members) {
      const tableId = base.get(guest.id) ?? null;
      if (!tableId) continue;
      if (!byTable.has(tableId)) byTable.set(tableId, { count: 0, units: 0 });
      const entry = byTable.get(tableId);
      entry.count += 1;
      entry.units += guest.seatUnits;
    }
    if (byTable.size === 0) continue;
    units.push({
      id: householdId,
      guests: members,
      tables: [...byTable.keys()].sort(byId),
      byTable,
    });
  }
  return units.sort((a, b) => byId(a.id, b.id));
}

/**
 * @param {object} problem normalized problem including the new household as confirmed
 * @param {Map<string, string|null>} currentAssignment existing seats (new household may be absent/null)
 * @param {string} newcomerHouseholdId household being placed
 * @param {{directThreshold?: number, maxIterations?: number}} options
 */
function repair(problem, currentAssignment, newcomerHouseholdId, options = {}) {
  const directThreshold = Number.isFinite(options.directThreshold)
    ? options.directThreshold
    : DIRECT_PENALTY_THRESHOLD;
  const newcomerHousehold = problem.householdById.get(newcomerHouseholdId);
  if (!newcomerHousehold) {
    return {
      feasible: false,
      reason: `Household ${newcomerHouseholdId} does not exist in this event.`,
    };
  }

  const newcomerGuests = problem.guests.filter((guest) => guest.householdId === newcomerHouseholdId);
  if (newcomerGuests.length === 0) {
    return {
      feasible: false,
      reason: `The ${newcomerHousehold.name} household has no confirmed guests to place.`,
    };
  }
  if (newcomerGuests.some((guest) => guest.locked)) {
    return {
      feasible: false,
      reason: `The ${newcomerHousehold.name} household contains a locked guest. Unlock them before recording the RSVP.`,
    };
  }

  const base = new Map();
  for (const guest of problem.guests) {
    if (guest.householdId === newcomerHouseholdId) base.set(guest.id, null);
    else base.set(guest.id, currentAssignment.get(guest.id) ?? null);
  }

  const baseHard = buildHardState(problem, base);
  const baseState = buildScoreState(problem, base);
  const needUnits = newcomerGuests.reduce((total, guest) => total + guest.seatUnits, 0);
  const needsAccessible = newcomerGuests.some((guest) => guest.needs.includes('wheelchair'));

  const eligibleTables = problem.tables.filter(
    (table) => table.capacity >= needUnits && (!needsAccessible || table.accessible),
  );
  if (eligibleTables.length === 0) {
    return {
      feasible: false,
      reason: `The ${newcomerHousehold.name} household needs ${needUnits} seat units at one ${needsAccessible ? 'accessible ' : ''}table, but no table is large enough.`,
      suggestion: `Add a table with at least ${needUnits} seats${needsAccessible ? ' and mark it accessible' : ''}, or split the household before recording the RSVP.`,
      details: { requiredSeatUnits: needUnits, accessibleRequired: needsAccessible, maxRelocations: 2 },
    };
  }

  const relocationUnits = buildRelocationUnits(problem, base, newcomerHouseholdId);

  function evaluate(unitMoves, tableId, hMoves) {
    const moves = [];
    for (const unitMove of unitMoves) {
      for (const guest of unitMove.unit.guests) {
        moves.push({ guestId: guest.id, toTableId: unitMove.toTableId });
      }
    }
    moves.push(...hMoves);
    if (!isMoveFeasible(baseHard, moves)) return null;
    const added = deltaScore(problem, baseState, moves);
    const unitsMoved = unitMoves.length;
    return {
      kind: unitsMoved === 0 ? 'direct' : 'relocate',
      tableId,
      hMoves,
      unitMoves,
      moves,
      added,
      cost: added + MOVE_COST * unitsMoved,
      unitsMoved,
    };
  }

  let bestDirect = null;
  let best = null;

  // Pass 1: direct placement, and collect the candidates that already fit.
  for (const table of eligibleTables) {
    const free = table.capacity - baseHard.occupancy.get(table.id);
    if (free < needUnits) continue;
    const hMoves = newcomerGuests.map((guest) => ({ guestId: guest.id, toTableId: table.id }));
    const candidate = evaluate([], table.id, hMoves);
    if (!candidate) continue;
    if (betterCandidate(candidate, bestDirect)) bestDirect = candidate;
    if (betterCandidate(candidate, best)) best = candidate;
  }

  // Early exit: cheap enough direct placement, zero existing guests move.
  if (bestDirect && bestDirect.added <= directThreshold + 1e-9) {
    return finalize(problem, base, baseHard, bestDirect, newcomerGuests, baseState);
  }

  // Pass 2: relocation search, only at tables that are too full for the newcomer.
  for (const table of eligibleTables) {
    const free = table.capacity - baseHard.occupancy.get(table.id);
    const deficit = needUnits - free;
    if (deficit <= 0) continue; // direct placement at this table was already considered

    const hMoves = newcomerGuests.map((guest) => ({ guestId: guest.id, toTableId: table.id }));
    const atTable = relocationUnits.filter((unit) => unit.byTable.has(table.id));

    // One unlocked household relocates.
    for (const unit of atTable) {
      if (unit.byTable.get(table.id).units < deficit) continue;
      const destinations = problem.tables.filter((candidate) => !unit.tables.includes(candidate.id));
      for (const destination of destinations) {
        const candidate = evaluate([{ unit, toTableId: destination.id }], table.id, hMoves);
        if (betterCandidate(candidate, best)) best = candidate;
      }
    }

    // Two unlocked households relocate. The pair must free enough units at the
    // newcomer's table; destinations may be any table they do not already occupy.
    for (let i = 0; i < atTable.length; i += 1) {
      for (let j = i + 1; j < atTable.length; j += 1) {
        const first = atTable[i];
        const second = atTable[j];
        const freed = first.byTable.get(table.id).units + second.byTable.get(table.id).units;
        if (freed < deficit) continue;
        const firstDestinations = problem.tables.filter((candidate) => !first.tables.includes(candidate.id));
        const secondDestinations = problem.tables.filter((candidate) => !second.tables.includes(candidate.id));
        for (const firstDestination of firstDestinations) {
          for (const secondDestination of secondDestinations) {
            const candidate = evaluate(
              [
                { unit: first, toTableId: firstDestination.id },
                { unit: second, toTableId: secondDestination.id },
              ],
              table.id,
              hMoves,
            );
            if (betterCandidate(candidate, best)) best = candidate;
          }
        }
      }
    }
  }

  if (!best) {
    return {
      feasible: false,
      reason: `No feasible placement for the ${newcomerHousehold.name} household was found without moving more than two unlocked households or breaking a hard constraint.`,
      suggestion: `Add another table with ${needUnits} seats${needsAccessible ? ' (accessible)' : ''}, or free ${needUnits} seat units at one table manually and try again.`,
      details: { requiredSeatUnits: needUnits, accessibleRequired: needsAccessible, maxRelocations: 2 },
    };
  }

  return finalize(problem, base, baseHard, best, newcomerGuests, baseState);
}

function finalize(problem, base, baseHard, candidate, newcomerGuests, baseState) {
  const assignment = applyMoves(base, candidate.moves);

  // Defensive guarantee: no locked guest changed table and no hard rule broke.
  for (const guest of problem.guests) {
    if (guest.locked && (assignment.get(guest.id) ?? null) !== (base.get(guest.id) ?? null)) {
      return { feasible: false, reason: `Locked guest ${guest.name} would have to move, so the RSVP cannot be placed automatically.` };
    }
  }
  if (!isMoveFeasible(baseHard, candidate.moves)) {
    return { feasible: false, reason: 'The selected placement would break a hard constraint.' };
  }

  const state = buildScoreState(problem, assignment);
  const movedGuests = [];
  for (const unitMove of candidate.unitMoves) {
    for (const guest of unitMove.unit.guests) {
      const fromTableId = base.get(guest.id) ?? null;
      const toTableId = unitMove.toTableId;
      if (fromTableId !== toTableId) {
        movedGuests.push({
          guestId: guest.id,
          name: guest.name,
          householdId: guest.householdId,
          fromTableId,
          toTableId,
        });
      }
    }
  }

  return {
    feasible: true,
    assignment,
    tableId: candidate.tableId,
    placement: newcomerGuests.map((guest) => ({ guestId: guest.id, tableId: candidate.tableId })),
    movedGuests,
    relocatedHouseholds: candidate.unitMoves.map((entry) => ({
      householdId: entry.unit.id,
      toTableId: entry.toTableId,
    })),
    unitsMoved: candidate.unitsMoved,
    zeroMoves: candidate.unitsMoved === 0,
    cost: candidate.cost,
    penaltyDelta: candidate.added,
    previousScore: baseState.score,
    score: state.score,
    state,
  };
}

module.exports = {
  DIRECT_PENALTY_THRESHOLD,
  MOVE_COST,
  repair,
};

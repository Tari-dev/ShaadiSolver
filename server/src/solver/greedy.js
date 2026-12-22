/**
 * Greedy construction: place the hardest households first, whole where
 * possible, and split a household only when no single table can hold it.
 */

const {
  byId,
  emptyAssignment,
  buildHardState,
  isMoveFeasible,
  checkHard,
  applyMoves,
} = require('./constraints');
const { buildScoreState, deltaScore } = require('./score');

function sumSeatUnits(guests) {
  return guests.reduce((total, guest) => total + guest.seatUnits, 0);
}

/**
 * Cheap whole-room checks that produce a useful reason before construction.
 */
function basicInfeasibilityReason(problem) {
  if (problem.guests.length === 0) return null;
  if (problem.tables.length === 0) {
    return 'No tables are defined. Add at least one table before solving.';
  }

  const totalUnits = sumSeatUnits(problem.guests);
  const totalCapacity = problem.tables.reduce((total, table) => total + table.capacity, 0);
  if (totalUnits > totalCapacity) {
    return `Total seat units (${totalUnits}) exceed total table capacity (${totalCapacity}). Add ${totalUnits - totalCapacity} seat units or remove guests.`;
  }

  const wheelchairGuests = problem.guests.filter((guest) => guest.needs.includes('wheelchair'));
  if (wheelchairGuests.length > 0) {
    const accessibleTables = problem.tables.filter((table) => table.accessible);
    if (accessibleTables.length === 0) {
      return 'Wheelchair users need an accessible table, but no table is marked accessible.';
    }
    const accessibleCapacity = accessibleTables.reduce((total, table) => total + table.capacity, 0);
    const wheelchairUnits = wheelchairGuests.length * 2;
    if (wheelchairUnits > accessibleCapacity) {
      return `Wheelchair users need ${wheelchairUnits} seat units at accessible tables, but accessible tables hold only ${accessibleCapacity}.`;
    }
  }

  for (const guest of problem.guests) {
    if (guest.locked && (!guest.lockedTableId || !problem.tableById.has(guest.lockedTableId))) {
      return `Locked guest ${guest.name} is not seated at a valid table. Seat them or unlock them before solving.`;
    }
  }

  return null;
}

function compareUnits(a, b) {
  for (const flag of ['hasWheelchair', 'hasApart', 'hasSenior']) {
    if (a[flag] !== b[flag]) return a[flag] ? -1 : 1;
  }
  if (a.units !== b.units) return b.units - a.units;
  if (a.guests.length !== b.guests.length) return b.guests.length - a.guests.length;
  return byId(a.householdId, b.householdId);
}

function compareSplitGuests(a, b) {
  const aWheelchair = a.needs.includes('wheelchair') ? 1 : 0;
  const bWheelchair = b.needs.includes('wheelchair') ? 1 : 0;
  if (aWheelchair !== bWheelchair) return bWheelchair - aWheelchair;
  const aSenior = a.ageGroup === 'senior' ? 1 : 0;
  const bSenior = b.ageGroup === 'senior' ? 1 : 0;
  if (aSenior !== bSenior) return bSenior - aSenior;
  if (a.seatUnits !== b.seatUnits) return b.seatUnits - a.seatUnits;
  return byId(a.id, b.id);
}

/**
 * Score-neutral tie-break: when two tables add the same penalty, keep warm
 * seats for the guests who need them most instead of filling them in id order.
 */
function tableComfort(guest, table) {
  if (guest.ageGroup === 'senior') {
    if (table.zone === 'warm') return 3;
    return table.zone === 'neutral' ? 1 : 0;
  }
  if (guest.ageGroup === 'child') return table.zone === 'warm' ? 2 : table.zone === 'neutral' ? 1 : 0;
  return table.zone === 'warm' ? 0 : 1;
}

function comfortFor(guests, table) {
  let total = 0;
  for (const guest of guests) total += tableComfort(guest, table);
  return total;
}

function guestFailureReason(guest) {
  if (guest.needs.includes('wheelchair')) {
    return `No accessible table has 2 free seat units for ${guest.name} without breaking an apart rule.`;
  }
  return `No table can take ${guest.name} without exceeding capacity or breaking an apart rule.`;
}

/**
 * @param {object} problem normalized problem from normalizeProblem()
 * @returns {{feasible: boolean, assignment?: Map, state?: object, score?: number, reason?: string}}
 */
function greedyPlace(problem) {
  const basicReason = basicInfeasibilityReason(problem);
  if (basicReason) return { feasible: false, reason: basicReason };

  let assignment = emptyAssignment(problem);
  let hard = buildHardState(problem, assignment);

  // 1. Pin locked guests first. Their existing seat is a hard constraint.
  const lockedGuests = problem.guests
    .filter((guest) => guest.locked)
    .slice()
    .sort((a, b) => byId(a.id, b.id));
  for (const guest of lockedGuests) {
    const moves = [{ guestId: guest.id, toTableId: guest.lockedTableId }];
    if (!isMoveFeasible(hard, moves)) {
      return {
        feasible: false,
        reason: `Locked guest ${guest.name} cannot stay at ${problem.tableById.get(guest.lockedTableId)?.name || 'their table'} because that would break a hard constraint. Unlock or move them, then solve again.`,
      };
    }
    assignment = applyMoves(assignment, moves);
    hard = buildHardState(problem, assignment);
  }

  let state = buildScoreState(problem, assignment);

  // 2. Group unlocked guests into household units and order by difficulty.
  const apartGuestIds = new Set();
  for (const rule of problem.rules) {
    if (rule.type === 'apart') for (const guestId of rule.guestIds) apartGuestIds.add(guestId);
  }
  const unitMap = new Map();
  for (const guest of problem.guests) {
    if (guest.locked) continue;
    if (!unitMap.has(guest.householdId)) {
      unitMap.set(guest.householdId, {
        householdId: guest.householdId,
        guests: [],
        units: 0,
        hasWheelchair: false,
        hasApart: false,
        hasSenior: false,
      });
    }
    const unit = unitMap.get(guest.householdId);
    unit.guests.push(guest);
    unit.units += guest.seatUnits;
    if (guest.needs.includes('wheelchair')) unit.hasWheelchair = true;
    if (apartGuestIds.has(guest.id)) unit.hasApart = true;
    if (guest.ageGroup === 'senior') unit.hasSenior = true;
  }
  const units = [...unitMap.values()].sort(compareUnits);

  // 3. Greedy placement, whole household first.
  for (const unit of units) {
    const wholeMoves = unit.guests.map((guest) => ({ guestId: guest.id, toTableId: null }));
    let wholeBest = null;
    for (const table of problem.tables) {
      for (const move of wholeMoves) move.toTableId = table.id;
      if (!isMoveFeasible(hard, wholeMoves)) continue;
      const delta = deltaScore(problem, state, wholeMoves);
      const comfort = comfortFor(unit.guests, table);
      if (
        !wholeBest ||
        delta < wholeBest.delta - 1e-9 ||
        (Math.abs(delta - wholeBest.delta) <= 1e-9 &&
          (comfort > wholeBest.comfort ||
            (comfort === wholeBest.comfort && byId(table.id, wholeBest.table.id) < 0)))
      ) {
        wholeBest = { table, delta, comfort, moves: wholeMoves.map((move) => ({ ...move })) };
      }
    }

    if (wholeBest) {
      assignment = applyMoves(assignment, wholeBest.moves);
      hard = buildHardState(problem, assignment);
      state = buildScoreState(problem, assignment);
      continue;
    }

    // 4. No single table fits the household: split it, hardest guest first.
    const orderedGuests = unit.guests.slice().sort(compareSplitGuests);
    for (const guest of orderedGuests) {
      let best = null;
      for (const table of problem.tables) {
        const moves = [{ guestId: guest.id, toTableId: table.id }];
        if (!isMoveFeasible(hard, moves)) continue;
        const delta = deltaScore(problem, state, moves);
        const comfort = comfortFor([guest], table);
        if (
          !best ||
          delta < best.delta - 1e-9 ||
          (Math.abs(delta - best.delta) <= 1e-9 &&
            (comfort > best.comfort || (comfort === best.comfort && byId(table.id, best.table.id) < 0)))
        ) {
          best = { table, delta, comfort };
        }
      }
      if (!best) return { feasible: false, reason: guestFailureReason(guest) };
      assignment = applyMoves(assignment, [{ guestId: guest.id, toTableId: best.table.id }]);
      hard = buildHardState(problem, assignment);
      state = buildScoreState(problem, assignment);
    }
  }

  const hardViolations = checkHard(problem, assignment);
  if (hardViolations.length > 0) {
    return { feasible: false, reason: hardViolations[0].message };
  }

  return { feasible: true, assignment, state, score: state.score };
}

module.exports = {
  basicInfeasibilityReason,
  guestFailureReason,
  greedyPlace,
  sumSeatUnits,
};

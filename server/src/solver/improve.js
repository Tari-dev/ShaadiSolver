/**
 * Seeded hill climbing: repeatedly propose moving a household unit to another
 * table, or swapping two units. Hard-infeasible proposals are rejected; an
 * accepted move must strictly lower the penalty. The RNG is local to the call,
 * so the same seed and input always produce the same plan.
 */

const { byId, applyMoves, buildHardState, isMoveFeasible } = require('./constraints');
const { buildScoreState, deltaScore } = require('./score');

function createRng(seed) {
  let state = (Number(seed) || 1) >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildMoveUnits(problem) {
  const map = new Map();
  for (const guest of problem.guests) {
    if (guest.locked) continue;
    if (!map.has(guest.householdId)) map.set(guest.householdId, { id: guest.householdId, guests: [] });
    map.get(guest.householdId).guests.push(guest);
  }
  return [...map.values()].sort((a, b) => byId(a.id, b.id));
}

function movesTo(unit, tableId, assignment) {
  const moves = [];
  for (const guest of unit.guests) {
    if ((assignment.get(guest.id) ?? null) !== tableId) {
      moves.push({ guestId: guest.id, toTableId: tableId });
    }
  }
  return moves;
}

function anchorTable(unit, assignment) {
  const counts = new Map();
  for (const guest of unit.guests) {
    const tableId = assignment.get(guest.id) ?? null;
    if (tableId) counts.set(tableId, (counts.get(tableId) || 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [tableId, count] of counts) {
    if (count > bestCount || (count === bestCount && (best === null || byId(tableId, best) < 0))) {
      best = tableId;
      bestCount = count;
    }
  }
  return best;
}

function improve(problem, initialAssignment, options = {}) {
  const seed = options.seed === undefined ? 1 : Number(options.seed);
  const maxIterations = Number.isInteger(options.maxIterations) ? options.maxIterations : 2500;
  const rng = createRng(seed);
  const units = buildMoveUnits(problem);

  let assignment = new Map(problem.guests.map((guest) => [guest.id, initialAssignment.get(guest.id) ?? null]));
  let hard = buildHardState(problem, assignment);
  let state = buildScoreState(problem, assignment);
  let accepted = 0;

  if (problem.tables.length > 0 && units.length > 0) {
    for (let iteration = 0; iteration < maxIterations; iteration += 1) {
      const useSwap = units.length >= 2 && rng() < 0.3;
      let moves = null;

      if (!useSwap) {
        const unit = units[Math.floor(rng() * units.length)];
        const table = problem.tables[Math.floor(rng() * problem.tables.length)];
        moves = movesTo(unit, table.id, assignment);
      } else {
        const firstIndex = Math.floor(rng() * units.length);
        let secondIndex = Math.floor(rng() * (units.length - 1));
        if (secondIndex >= firstIndex) secondIndex += 1;
        const first = units[firstIndex];
        const second = units[secondIndex];
        const firstAnchor = anchorTable(first, assignment);
        const secondAnchor = anchorTable(second, assignment);
        if (firstAnchor && secondAnchor && firstAnchor !== secondAnchor) {
          moves = [
            ...movesTo(first, secondAnchor, assignment),
            ...movesTo(second, firstAnchor, assignment),
          ];
        }
      }

      if (!moves || moves.length === 0) continue;
      if (!isMoveFeasible(hard, moves)) continue;

      const delta = deltaScore(problem, state, moves);
      if (delta >= -1e-9) continue;

      assignment = applyMoves(assignment, moves);
      hard = buildHardState(problem, assignment);
      state = buildScoreState(problem, assignment);
      accepted += 1;
    }
  }

  return { assignment, state, score: state.score, iterations: maxIterations, accepted, seed };
}

module.exports = { createRng, buildMoveUnits, anchorTable, improve };

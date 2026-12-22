/**
 * Solver entry points. Everything in this folder is pure with respect to the
 * database and HTTP: callers pass a problem snapshot and receive assignments.
 */

const constraints = require('./constraints');
const scoring = require('./score');
const { greedyPlace } = require('./greedy');
const { improve } = require('./improve');
const repairModule = require('./repair');

function ensureNormalized(input) {
  return input && input.guestById && input.tableById && input.householdById
    ? input
    : constraints.normalizeProblem(input);
}

/**
 * Full initial solve: greedy construction followed by seeded local search.
 */
function solve(input, options = {}) {
  const problem = ensureNormalized(input);
  const seed = options.seed === undefined ? 1 : Number(options.seed);

  if (problem.guests.length === 0) {
    return {
      feasible: true,
      assignments: [],
      score: 0,
      rawScore: 0,
      violations: [],
      iterations: 0,
      accepted: 0,
      seed,
      stats: {
        guestCount: 0,
        tableCount: problem.tables.length,
        totalSeatUnits: 0,
      },
    };
  }

  const greedy = greedyPlace(problem);
  if (!greedy.feasible) return { feasible: false, reason: greedy.reason };

  const improved = improve(problem, greedy.assignment, {
    seed,
    maxIterations: options.maxIterations,
  });
  const hardViolations = constraints.checkHard(problem, improved.assignment);
  if (hardViolations.length > 0) {
    return { feasible: false, reason: hardViolations[0].message };
  }

  const state = scoring.buildScoreState(problem, improved.assignment);
  const assignments = problem.guests.map((guest) => ({
    guestId: guest.id,
    tableId: improved.assignment.get(guest.id),
  }));

  return {
    feasible: true,
    assignments,
    score: constraints.roundScore(state.score),
    rawScore: state.score,
    violations: scoring.buildViolations(problem, state),
    iterations: improved.iterations,
    accepted: improved.accepted,
    seed: improved.seed,
    stats: {
      guestCount: problem.guests.length,
      tableCount: problem.tables.length,
      totalSeatUnits: state.totalUnits,
    },
  };
}

/**
 * Late-RSVP placement. `currentAssignment` maps existing guest ids to table ids
 * (or null). The newcomer household is already present in `problem`.
 */
function repair(input, currentAssignment, newcomerHouseholdId, options = {}) {
  const problem = ensureNormalized(input);
  const result = repairModule.repair(problem, currentAssignment, newcomerHouseholdId, options);
  if (!result.feasible) return result;
  const { state, ...rest } = result;
  return {
    ...rest,
    score: constraints.roundScore(result.score),
    rawScore: result.score,
    previousScore: constraints.roundScore(result.previousScore),
    violations: scoring.buildViolations(problem, state),
  };
}

module.exports = {
  solve,
  repair,
  DIRECT_PENALTY_THRESHOLD: repairModule.DIRECT_PENALTY_THRESHOLD,
  MOVE_COST: repairModule.MOVE_COST,
  ...constraints,
  ...scoring,
  greedyPlace,
  improve,
};

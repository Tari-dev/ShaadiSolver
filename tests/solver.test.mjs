import { describe, test } from 'node:test';
import { expect } from './expect.mjs';
import {
  normalizeProblem,
  buildHardState,
  moveViolations,
  isMoveFeasible,
  checkHard,
  applyMoves,
  seatUnitsForNeeds,
  buildScoreState,
  buildViolations,
  deltaScore,
  greedyPlace,
  improve,
  solve,
  repair,
} from '../src/lib/solver/index.js';
import { createRng } from '../src/lib/solver/improve.js';
import { table, household, guest, problem } from './helpers.mjs';

function assignmentOf(problemValue, entries) {
  return new Map(entries.map(([guestId, tableId]) => [guestId, tableId]));
}

describe('solver constraints', () => {
  test('a wheelchair user reserves two seat units', () => {
    expect(seatUnitsForNeeds([])).toBe(1);
    expect(seatUnitsForNeeds(['mobility'])).toBe(1);
    expect(seatUnitsForNeeds(['wheelchair'])).toBe(2);
    expect(seatUnitsForNeeds(['wheelchair', 'mobility'])).toBe(2);

    const normalized = normalizeProblem(
      problem({
        guests: [guest('g1', 'h1', { needs: ['wheelchair'] })],
      }),
    );
    expect(normalized.guests[0].seatUnits).toBe(2);
  });

  test('capacity is measured in seat units, not heads', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1', { capacity: 2 })],
        households: [household('h1'), household('h2')],
        guests: [guest('adult', 'h1'), guest('wheelchair', 'h2', { needs: ['wheelchair'] })],
      }),
    );

    // One adult (1 unit) plus one wheelchair user (2 units) is 3 units on a
    // 2-seat table. A naive head count would wrongly allow this.
    const hard = buildHardState(p, assignmentOf(p, [['adult', 't1']]));
    const violations = moveViolations(hard, [{ guestId: 'wheelchair', toTableId: 't1' }]);
    expect(violations.map((v) => v.code)).toContain('CAPACITY_EXCEEDED');
    expect(isMoveFeasible(hard, [{ guestId: 'wheelchair', toTableId: 't1' }])).toBe(false);
  });

  test('a table filled to exactly its seat-unit capacity is allowed', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1', { capacity: 4, accessible: true })],
        households: [household('h1'), household('h2')],
        guests: [guest('a', 'h1'), guest('b', 'h1'), guest('wheelchair', 'h2', { needs: ['wheelchair'] })],
      }),
    );
    const assignment = assignmentOf(p, [
      ['a', 't1'],
      ['b', 't1'],
      ['wheelchair', 't1'],
    ]);
    expect(checkHard(p, assignment)).toEqual([]);
    const hard = buildHardState(p, assignmentOf(p, [['a', 't1'], ['b', 't1']]));
    expect(isMoveFeasible(hard, [{ guestId: 'wheelchair', toTableId: 't1' }])).toBe(true);
  });

  test('apart rules are hard and apply across households', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1'), table('t2')],
        households: [household('h1'), household('h2')],
        guests: [guest('uncleA', 'h1'), guest('uncleB', 'h2')],
        rules: [{ id: 'r1', type: 'apart', guestIds: ['uncleA', 'uncleB'] }],
      }),
    );
    const assignment = assignmentOf(p, [['uncleA', 't1']]);
    const hard = buildHardState(p, assignment);
    const violations = moveViolations(hard, [{ guestId: 'uncleB', toTableId: 't1' }]);
    expect(violations).toHaveLength(1);
    expect(violations[0].code).toBe('APART_RULE_BROKEN');
    expect(isMoveFeasible(hard, [{ guestId: 'uncleB', toTableId: 't2' }])).toBe(true);
  });

  test('together rules are soft: they do not block a move', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1'), table('t2')],
        households: [household('h1'), household('h2')],
        guests: [guest('a', 'h1'), guest('b', 'h2')],
        rules: [{ id: 'r1', type: 'together', guestIds: ['a', 'b'] }],
      }),
    );
    const hard = buildHardState(p, assignmentOf(p, [['a', 't1'], ['b', 't2']]));
    expect(isMoveFeasible(hard, [{ guestId: 'b', toTableId: 't1' }])).toBe(true);

    const broken = buildScoreState(p, assignmentOf(p, [['a', 't1'], ['b', 't2']]));
    const fixed = buildScoreState(p, assignmentOf(p, [['a', 't1'], ['b', 't1']]));
    expect(broken.score).toBeGreaterThan(fixed.score);
    const violation = buildViolations(p, broken).find((v) => v.code === 'TOGETHER_RULE_BROKEN');
    expect(violation).toBeDefined();
    expect(violation.penalty).toBe(6);
    expect(violation.message).toMatch(/must sit together/);
    expect(buildViolations(p, fixed).some((v) => v.code === 'TOGETHER_RULE_BROKEN')).toBe(false);
  });

  test('wheelchair users may only sit at accessible tables', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('plain', { accessible: false }), table('ramp', { accessible: true })],
        households: [household('h1')],
        guests: [guest('w', 'h1', { needs: ['wheelchair'] })],
      }),
    );
    const hard = buildHardState(p, new Map());
    expect(moveViolations(hard, [{ guestId: 'w', toTableId: 'plain' }])[0].code).toBe(
      'INACCESSIBLE_TABLE',
    );
    expect(isMoveFeasible(hard, [{ guestId: 'w', toTableId: 'ramp' }])).toBe(true);
  });

  test('locked guests are pinned to their original table', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1'), table('t2')],
        households: [household('h1')],
        guests: [guest('locked', 'h1', { tableId: 't1', locked: true }), guest('free', 'h1')],
      }),
    );

    expect(p.guests[0].lockedTableId).toBe('t1');
    // Moving the locked guest breaks a hard constraint during an audit.
    const moved = assignmentOf(p, [['locked', 't2'], ['free', 't1']]);
    expect(checkHard(p, moved).map((v) => v.code)).toContain('LOCKED_GUEST_MOVED');

    // checkHard only enforces locking; moveViolations is for candidate moves.
    const hard = buildHardState(p, new Map([['locked', 't1']]));
    expect(moveViolations(hard, [{ guestId: 'free', toTableId: 't2' }])).toEqual([]);

    const result = greedyPlace(p);
    expect(result.feasible).toBe(true);
    expect(result.assignment.get('locked')).toBe('t1');
  });

  test('pending and declined households are excluded from the active problem', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1')],
        households: [
          household('confirmed'),
          household('pending', { rsvpStatus: 'pending' }),
          household('declined', { rsvpStatus: 'declined' }),
        ],
        guests: [
          guest('a', 'confirmed'),
          guest('b', 'pending'),
          guest('c', 'declined'),
        ],
        rules: [{ id: 'r1', type: 'together', guestIds: ['a', 'b'] }],
      }),
    );

    expect(p.guests.map((g) => g.id)).toEqual(['a']);
    // A rule mentioning a pending guest is not active yet and creates no phantom penalty.
    expect(p.rules).toEqual([]);
  });
});

describe('delta scoring', () => {
  function randomProblem(seed) {
    const rng = createRng(seed);
    const ages = ['child', 'adult', 'adult', 'senior'];
    const tables = [
      table('t1', { capacity: 10, zone: 'warm', accessible: true }),
      table('t2', { capacity: 10, zone: 'neutral' }),
      table('t3', { capacity: 10, zone: 'draughty', accessible: true }),
      table('t4', { capacity: 8, zone: 'warm' }),
    ];
    const households = [];
    const guests = [];
    for (let h = 0; h < 6; h += 1) {
      const householdId = `h${h}`;
      households.push(household(householdId));
      const members = 2 + Math.floor(rng() * 3);
      for (let m = 0; m < members; m += 1) {
        const id = `g${h}-${m}`;
        const needs = rng() < 0.15 ? ['wheelchair'] : [];
        guests.push(
          guest(id, householdId, {
            ageGroup: ages[Math.floor(rng() * ages.length)],
            needs,
          }),
        );
      }
    }
    const rules = [
      { id: 'apart1', type: 'apart', guestIds: ['g0-0', 'g1-0'] },
      { id: 'together1', type: 'together', guestIds: ['g2-0', 'g2-1', 'g3-0'] },
      { id: 'together2', type: 'together', guestIds: ['g4-0', 'g5-0'] },
    ];
    return normalizeProblem(problem({ tables, households, guests, rules }));
  }

  test('deltaScore matches a full recompute across many random moves', () => {
    const p = randomProblem(42);
    const greedy = greedyPlace(p);
    expect(greedy.feasible).toBe(true);

    const rng = createRng(7);
    let assignment = greedy.assignment;
    let state = buildScoreState(p, assignment);
    const targets = [...p.tables.map((t) => t.id), null];

    for (let step = 0; step < 200; step += 1) {
      const guestValue = p.guests[Math.floor(rng() * p.guests.length)];
      const from = assignment.get(guestValue.id) ?? null;
      let to = targets[Math.floor(rng() * targets.length)];
      if (to === from) to = targets[(targets.indexOf(to) + 1) % targets.length];

      const moves = [{ guestId: guestValue.id, toTableId: to }];
      const delta = deltaScore(p, state, moves);
      assignment = applyMoves(assignment, moves);
      const full = buildScoreState(p, assignment);
      expect(Math.abs(state.score + delta - full.score)).toBeLessThan(1e-6);
      state = full;
    }
  });

  test('deltaScore handles seating and unseating every member of a household in one batch', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1', { capacity: 4, zone: 'warm' }), table('t2', { capacity: 4 })],
        households: [household('h1'), household('h2')],
        guests: [
          guest('senior', 'h1', { ageGroup: 'senior' }),
          guest('child', 'h1', { ageGroup: 'child' }),
          guest('adult', 'h2'),
        ],
        rules: [{ id: 'r1', type: 'together', guestIds: ['senior', 'adult'] }],
      }),
    );

    const empty = new Map(p.guests.map((g) => [g.id, null]));
    const before = buildScoreState(p, empty);
    const batch = [
      { guestId: 'senior', toTableId: 't1' },
      { guestId: 'child', toTableId: 't1' },
      { guestId: 'adult', toTableId: 't2' },
    ];
    const delta = deltaScore(p, before, batch);
    const after = buildScoreState(p, applyMoves(empty, batch));
    expect(Math.abs(before.score + delta - after.score)).toBeLessThan(1e-9);

    const back = batch.map((move) => ({ guestId: move.guestId, toTableId: null }));
    const unseatDelta = deltaScore(p, after, back);
    expect(Math.abs(after.score + unseatDelta - before.score)).toBeLessThan(1e-9);
  });
});

describe('greedy and local search', () => {
  function sampleProblem() {
    return problem({
      tables: [
        table('warm-1', { capacity: 4, zone: 'warm', accessible: true }),
        table('warm-2', { capacity: 4, zone: 'warm' }),
        table('neutral-1', { capacity: 6, zone: 'neutral', accessible: true }),
        table('draughty-1', { capacity: 4, zone: 'draughty' }),
      ],
      households: [
        household('h-seniors'),
        household('h-family'),
        household('h-uncles-a'),
        household('h-uncles-b'),
        household('h-wheel'),
        household('h-big'),
      ],
      guests: [
        guest('senior-1', 'h-seniors', { ageGroup: 'senior' }),
        guest('senior-2', 'h-seniors', { ageGroup: 'senior' }),
        guest('child-1', 'h-family', { ageGroup: 'child' }),
        guest('child-2', 'h-family', { ageGroup: 'child' }),
        guest('adult-1', 'h-family'),
        guest('uncle-a', 'h-uncles-a'),
        guest('uncle-b', 'h-uncles-b'),
        guest('wheelchair-1', 'h-wheel', { ageGroup: 'senior', needs: ['wheelchair'] }),
        guest('big-1', 'h-big'),
        guest('big-2', 'h-big'),
        guest('big-3', 'h-big'),
        guest('big-4', 'h-big'),
        guest('big-5', 'h-big'),
      ],
      rules: [
        { id: 'apart-uncles', type: 'apart', guestIds: ['uncle-a', 'uncle-b'] },
        { id: 'together-family', type: 'together', guestIds: ['child-1', 'adult-1'] },
      ],
    });
  }

  test('greedy placement has no hard violations and keeps households together when they fit', () => {
    const p = normalizeProblem(sampleProblem());
    const result = greedyPlace(p);
    expect(result.feasible).toBe(true);
    expect(checkHard(p, result.assignment)).toEqual([]);
    expect(result.assignment.get('uncle-a')).not.toBe(result.assignment.get('uncle-b'));
    expect(result.assignment.get('wheelchair-1')).toBe('warm-1');
    // The 3-member family fits at a single table, so it should not be split.
    const familyTables = new Set([
      result.assignment.get('child-1'),
      result.assignment.get('child-2'),
      result.assignment.get('adult-1'),
    ]);
    expect(familyTables.size).toBe(1);
  });

  test('the same seed produces the same plan and score', () => {
    const p = normalizeProblem(sampleProblem());
    const first = solve(p, { seed: 123, maxIterations: 500 });
    const second = solve(p, { seed: 123, maxIterations: 500 });
    expect(first.feasible).toBe(true);
    expect(second.feasible).toBe(true);
    expect(second.assignments).toEqual(first.assignments);
    expect(second.score).toBe(first.score);
    expect(second.iterations).toBe(first.iterations);
  });

  test('different seeds can explore differently but both remain hard-feasible', () => {
    const p = normalizeProblem(sampleProblem());
    const first = solve(p, { seed: 1, maxIterations: 300 });
    const second = solve(p, { seed: 99, maxIterations: 300 });
    expect(checkHard(p, new Map(first.assignments.map((a) => [a.guestId, a.tableId])))).toEqual([]);
    expect(checkHard(p, new Map(second.assignments.map((a) => [a.guestId, a.tableId])))).toEqual([]);
  });

  test('local search never worsens the greedy score', () => {
    const p = normalizeProblem(sampleProblem());
    const greedy = greedyPlace(p);
    const improved = improve(p, greedy.assignment, { seed: 5, maxIterations: 500 });
    expect(improved.score).toBeLessThanOrEqual(greedy.score + 1e-9);
    expect(checkHard(p, improved.assignment)).toEqual([]);
  });

  test('locked guests are not moved by local search', () => {
    const raw = sampleProblem();
    const p0 = normalizeProblem(raw);
    const initial = greedyPlace(p0).assignment;
    const lockedId = 'child-1';
    const lockedTable = initial.get(lockedId);
    raw.guests = raw.guests.map((g) =>
      g.id === lockedId ? { ...g, locked: true, tableId: lockedTable } : g,
    );
    const p = normalizeProblem(raw);
    const result = solve(p, { seed: 3, maxIterations: 500 });
    expect(result.feasible).toBe(true);
    const placement = new Map(result.assignments.map((a) => [a.guestId, a.tableId]));
    expect(placement.get(lockedId)).toBe(lockedTable);
  });

  test('reports soft-rule violations with plain-language messages', () => {
    // One warm table with room for only one senior, and two seniors.
    const p = normalizeProblem(
      problem({
        tables: [table('warm', { capacity: 1, zone: 'warm' }), table('cold', { capacity: 4, zone: 'draughty' })],
        households: [household('h1'), household('h2')],
        guests: [
          guest('s1', 'h1', { ageGroup: 'senior' }),
          guest('s2', 'h2', { ageGroup: 'senior' }),
        ],
      }),
    );
    const result = solve(p, { seed: 1, maxIterations: 200 });
    expect(result.feasible).toBe(true);
    const draughty = result.violations.find((v) => v.code === 'SENIOR_DRAUGHTY');
    expect(draughty).toBeDefined();
    expect(draughty.message).toMatch(/senior seated at/);
    expect(draughty.penalty).toBe(10);
  });

  test('infeasible input returns a reason instead of a bad plan', () => {
    const noTable = normalizeProblem(
      problem({ households: [household('h1')], guests: [guest('g1', 'h1')] }),
    );
    expect(solve(noTable).feasible).toBe(false);
    expect(solve(noTable).reason).toMatch(/No tables/);

    const overCapacity = normalizeProblem(
      problem({
        tables: [table('t1', { capacity: 2 })],
        households: [household('h1')],
        guests: [guest('w1', 'h1', { needs: ['wheelchair'] }), guest('g2', 'h1')],
      }),
    );
    const overResult = solve(overCapacity);
    expect(overResult.feasible).toBe(false);
    expect(overResult.reason).toMatch(/exceed/);

    const noAccessible = normalizeProblem(
      problem({
        tables: [table('t1', { capacity: 10, accessible: false })],
        households: [household('h1')],
        guests: [guest('w1', 'h1', { needs: ['wheelchair'] })],
      }),
    );
    const accessibleResult = solve(noAccessible);
    expect(accessibleResult.feasible).toBe(false);
    expect(accessibleResult.reason).toMatch(/accessible/);
  });

  test('an apart rule can make greedy placement infeasible and say why', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('only', { capacity: 10 })],
        households: [household('h1'), household('h2')],
        guests: [guest('a', 'h1'), guest('b', 'h2')],
        rules: [{ id: 'r1', type: 'apart', guestIds: ['a', 'b'] }],
      }),
    );
    const result = solve(p);
    expect(result.feasible).toBe(false);
    expect(result.reason).toMatch(/apart/);
  });

  test('a split household is allowed when no single table is large enough', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1', { capacity: 3 }), table('t2', { capacity: 3 })],
        households: [household('big')],
        guests: ['a', 'b', 'c', 'd', 'e'].map((id) => guest(id, 'big')),
      }),
    );
    const result = solve(p, { seed: 1, maxIterations: 100 });
    expect(result.feasible).toBe(true);
    const tablesUsed = new Set(result.assignments.map((a) => a.tableId));
    expect(tablesUsed.size).toBe(2);
    expect(result.violations.some((v) => v.code === 'HOUSEHOLD_SPLIT')).toBe(true);
  });

  test('400 guests solve under two seconds with no hard violations', () => {
    const zones = ['warm', 'neutral', 'draughty'];
    const tablesValue = [];
    for (let i = 0; i < 40; i += 1) {
      tablesValue.push(
        table(`table-${i}`, {
          capacity: 12,
          zone: zones[i % 3],
          accessible: i % 4 === 0,
        }),
      );
    }
    const householdsValue = [];
    const guestsValue = [];
    for (let h = 0; h < 100; h += 1) {
      const householdId = `household-${String(h).padStart(3, '0')}`;
      householdsValue.push(household(householdId));
      for (let m = 0; m < 4; m += 1) {
        const id = `${householdId}-guest-${m}`;
        const wheelchair = m === 0 && h % 10 === 0;
        guestsValue.push(
          guest(id, householdId, {
            ageGroup: m === 0 ? 'senior' : m === 1 ? 'child' : 'adult',
            needs: wheelchair ? ['wheelchair'] : [],
          }),
        );
      }
    }
    const p = normalizeProblem(
      problem({ tables: tablesValue, households: householdsValue, guests: guestsValue }),
    );

    const started = Date.now();
    const result = solve(p, { seed: 1, maxIterations: 2500 });
    const elapsed = Date.now() - started;

    expect(result.feasible).toBe(true);
    expect(result.assignments).toHaveLength(400);
    expect(checkHard(p, new Map(result.assignments.map((a) => [a.guestId, a.tableId])))).toEqual([]);
    expect(elapsed).toBeLessThan(2000);
  });
});

describe('late RSVP repair', () => {
  test('direct placement is preferred when it is cheap enough, moving nobody', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('warm', { capacity: 4, zone: 'warm' }), table('neutral', { capacity: 4 })],
        households: [
          household('h1'),
          household('h2'),
          household('h3'),
          household('h4'),
          household('newcomer'),
        ],
        guests: [
          guest('a1', 'h1'),
          guest('a2', 'h1'),
          guest('b1', 'h2'),
          guest('b2', 'h2'),
          guest('n1', 'newcomer'),
          guest('n2', 'newcomer'),
        ],
      }),
    );
    const assignment = assignmentOf(p, [
      ['a1', 'warm'],
      ['a2', 'warm'],
      ['b1', 'neutral'],
      ['b2', 'neutral'],
      ['n1', null],
      ['n2', null],
    ]);
    const result = repair(p, assignment, 'newcomer', { directThreshold: 8 });
    expect(result.feasible).toBe(true);
    expect(result.zeroMoves).toBe(true);
    expect(result.unitsMoved).toBe(0);
    expect(result.movedGuests).toEqual([]);
    expect(result.placement).toHaveLength(2);
    expect(checkHard(p, result.assignment)).toEqual([]);
  });

  test('relocates the one household that frees the warm table in a single move', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('warm', { capacity: 8, zone: 'warm' }), table('neutral', { capacity: 10 })],
        households: [
          household('h-warm-small'),
          household('h-warm-five'),
          household('h-neutral'),
          household('h-newcomer'),
        ],
        guests: [
          guest('s1', 'h-warm-small'),
          guest('s2', 'h-warm-small'),
          ...['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => guest(id, 'h-warm-five')),
          guest('n1', 'h-neutral'),
          guest('n2', 'h-neutral'),
          guest('locked', 'h-warm-small', { locked: true, tableId: 'warm' }),
          ...[1, 2, 3, 4, 5].map((i) =>
            guest(`senior${i}`, 'h-newcomer', { ageGroup: 'senior' }),
          ),
        ],
        rules: [{ id: 'together-small', type: 'together', guestIds: ['s1', 's2'] }],
      }),
    );
    const assignment = assignmentOf(p, [
      ['s1', 'warm'],
      ['s2', 'warm'],
      ['locked', 'warm'],
      ['m1', 'warm'],
      ['m2', 'warm'],
      ['m3', 'warm'],
      ['m4', 'warm'],
      ['m5', 'warm'],
      ['n1', 'neutral'],
      ['n2', 'neutral'],
      ['senior1', null],
      ['senior2', null],
      ['senior3', null],
      ['senior4', null],
      ['senior5', null],
    ]);

    const result = repair(p, assignment, 'h-newcomer');
    expect(result.feasible).toBe(true);
    expect(result.unitsMoved).toBe(1);
    expect(result.zeroMoves).toBe(false);
    expect(result.tableId).toBe('warm');
    // Only the 5-person unlocked household moves; the locked guest stays put.
    expect(result.movedGuests.map((g) => g.guestId).sort()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(result.relocatedHouseholds).toEqual([{ householdId: 'h-warm-five', toTableId: 'neutral' }]);
    expect(result.assignment.get('locked')).toBe('warm');
    expect(result.assignment.get('senior1')).toBe('warm');
    expect(checkHard(p, result.assignment)).toEqual([]);
    const state = buildScoreState(p, result.assignment);
    expect(result.score).toBe(state.score);
  });

  test('never relocates a household that contains a locked guest', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('warm', { capacity: 7, zone: 'warm' }), table('neutral', { capacity: 12 })],
        households: [
          household('h-small'),
          household('h-five-locked'),
          household('h-neutral'),
          household('h-newcomer'),
        ],
        guests: [
          guest('s1', 'h-small', { tableId: 'warm', locked: true }),
          guest('s2', 'h-small'),
          guest('m1', 'h-five-locked', { tableId: 'warm', locked: true }),
          guest('m2', 'h-five-locked'),
          guest('m3', 'h-five-locked'),
          guest('m4', 'h-five-locked'),
          guest('m5', 'h-five-locked'),
          ...Array.from({ length: 10 }, (_, index) => guest(`n${index + 1}`, 'h-neutral')),
          ...[1, 2, 3, 4, 5].map((i) =>
            guest(`senior${i}`, 'h-newcomer', { ageGroup: 'senior' }),
          ),
        ],
      }),
    );
    const assignment = assignmentOf(p, [
      ['s1', 'warm'],
      ['s2', 'warm'],
      ['m1', 'warm'],
      ['m2', 'warm'],
      ['m3', 'warm'],
      ['m4', 'warm'],
      ['m5', 'warm'],
      ...Array.from({ length: 10 }, (_, index) => [`n${index + 1}`, 'neutral']),
      ['senior1', null],
      ['senior2', null],
      ['senior3', null],
      ['senior4', null],
      ['senior5', null],
    ]);

    const result = repair(p, assignment, 'h-newcomer');
    // Both households at the warm table contain a locked guest, and the
    // neutral table is full: no feasible placement without moving a locked guest.
    expect(result.feasible).toBe(false);
    expect(result.reason).toMatch(/newcomer/);
    expect(result.suggestion).toBeTruthy();
  });

  test('returns 422-style infeasibility when the household is larger than any table', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('t1', { capacity: 3 })],
        households: [household('newcomer')],
        guests: [guest('a', 'newcomer'), guest('b', 'newcomer'), guest('c', 'newcomer'), guest('d', 'newcomer')],
      }),
    );
    const result = repair(p, new Map(), 'newcomer');
    expect(result.feasible).toBe(false);
    expect(result.reason).toMatch(/needs 4 seat units/);
    expect(result.suggestion).toMatch(/Add a table/);
  });

  test('a new household needing a wheelchair is only placed at an accessible table', () => {
    const p = normalizeProblem(
      problem({
        tables: [table('plain', { capacity: 8, zone: 'warm' }), table('ramp', { capacity: 8, zone: 'neutral', accessible: true })],
        households: [household('newcomer')],
        guests: [guest('a', 'newcomer', { needs: ['wheelchair'] })],
      }),
    );
    const result = repair(p, new Map(), 'newcomer');
    expect(result.feasible).toBe(true);
    expect(result.placement).toEqual([{ guestId: 'a', tableId: 'ramp' }]);
    expect(checkHard(p, result.assignment)).toEqual([]);
  });
});

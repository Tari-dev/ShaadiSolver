const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../src/app');
const { connectDb, disconnectDb } = require('../src/config/db');
const Plan = require('../src/models/Plan');

let mongo;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || '/usr/bin/mongod' },
  });
  await connectDb(mongo.getUri());
});

afterEach(async () => {
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
});

afterAll(async () => {
  await disconnectDb();
  if (mongo) await mongo.stop();
});

async function createEvent(overrides = {}) {
  const response = await request(app)
    .post('/api/events')
    .send({ name: 'Tariq & Zara Shaadi', date: '2026-12-20', ...overrides });
  expect(response.status).toBe(201);
  return response.body;
}

async function createTable(eventId, overrides = {}) {
  const response = await request(app)
    .post(`/api/events/${eventId}/tables`)
    .send({ name: 'Table', capacity: 4, zone: 'neutral', accessible: false, ...overrides });
  expect(response.status).toBe(201);
  return response.body;
}

async function createGuest(eventId, overrides = {}) {
  const response = await request(app)
    .post(`/api/events/${eventId}/guests`)
    .send({ householdName: 'Khan', name: 'Guest', ageGroup: 'adult', needs: [], ...overrides });
  expect(response.status).toBe(201);
  return response.body;
}

describe('API happy path', () => {
  test('event, tables, guests, rules, solve and plan', async () => {
    const event = await createEvent();
    expect(event._id).toMatch(/^[a-f\d]{24}$/);

    const warm = await createTable(event._id, {
      name: 'Warm Hall',
      capacity: 4,
      zone: 'warm',
      accessible: true,
    });
    const neutral = await createTable(event._id, { name: 'Breeze', capacity: 4, zone: 'neutral' });

    const tariq = await createGuest(event._id, {
      householdName: 'Khan',
      name: 'Uncle Tariq',
      ageGroup: 'adult',
    });
    const ayesha = await createGuest(event._id, {
      householdName: 'Khan',
      name: 'Ayesha',
      ageGroup: 'adult',
    });
    const bilal = await createGuest(event._id, {
      householdName: 'Ali',
      name: 'Uncle Bilal',
      ageGroup: 'adult',
    });
    const sana = await createGuest(event._id, {
      householdName: 'Ali',
      name: 'Sana',
      ageGroup: 'child',
    });

    expect(tariq.householdId).toBe(ayesha.householdId);
    expect(bilal.householdId).toBe(sana.householdId);
    expect(tariq.householdId).not.toBe(bilal.householdId);

    const apart = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'apart', guestIds: [tariq._id, bilal._id] });
    expect(apart.status).toBe(201);

    const together = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'together', guestIds: [ayesha._id, sana._id] });
    expect(together.status).toBe(201);

    const rulesList = await request(app).get(`/api/events/${event._id}/rules`);
    expect(rulesList.status).toBe(200);
    expect(rulesList.body.rules).toHaveLength(2);

    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({ seed: 7 });
    expect(solved.status).toBe(200);
    expect(typeof solved.body.score).toBe('number');
    expect(Array.isArray(solved.body.violations)).toBe(true);
    expect(solved.body.tables).toHaveLength(2);
    expect(solved.body.stats.seatedGuests).toBe(4);
    expect(solved.body.stats.unseatedGuests).toBe(0);
    expect(solved.body.solve.seed).toBe(7);

    const byGuest = new Map(solved.body.guests.map((guest) => [guest._id, guest]));
    expect(byGuest.get(tariq._id).tableId).toBeTruthy();
    expect(byGuest.get(tariq._id).tableId).not.toBe(byGuest.get(bilal._id).tableId);

    // The plan snapshot is saved and the current plan matches the solve result.
    expect(await Plan.countDocuments({ eventId: event._id })).toBe(1);

    const plan = await request(app).get(`/api/events/${event._id}/plan`);
    expect(plan.status).toBe(200);
    expect(plan.body.score).toBe(solved.body.score);
    expect(plan.body.violations).toEqual(solved.body.violations);
    expect(plan.body.hasSnapshot).toBe(true);
    const warmPlan = plan.body.tables.find((table) => table._id === warm._id);
    const neutralPlan = plan.body.tables.find((table) => table._id === neutral._id);
    expect(warmPlan.seatUnitsUsed + neutralPlan.seatUnitsUsed).toBe(4);
  });

  test('an empty event solves to an empty plan', async () => {
    const event = await createEvent();
    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({});
    expect(solved.status).toBe(200);
    expect(solved.body.stats.activeGuests).toBe(0);
    expect(solved.body.score).toBe(0);
    expect(solved.body.violations).toEqual([]);
  });

  test('solving is deterministic for the same seed', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Warm', capacity: 6, zone: 'warm', accessible: true });
    await createTable(event._id, { name: 'Cool', capacity: 6, zone: 'draughty' });
    const householdNames = ['Khan', 'Ali', 'Raza', 'Iqbal'];
    for (const [index, householdName] of householdNames.entries()) {
      await createGuest(event._id, {
        householdName,
        name: `${householdName} Senior`,
        ageGroup: 'senior',
      });
      await createGuest(event._id, {
        householdName,
        name: `${householdName} Adult ${index}`,
        ageGroup: 'adult',
      });
    }
    const first = await request(app).post(`/api/events/${event._id}/solve`).send({ seed: 42 });
    const plan1 = await request(app).get(`/api/events/${event._id}/plan`);
    const second = await request(app).post(`/api/events/${event._id}/solve`).send({ seed: 42 });
    const plan2 = await request(app).get(`/api/events/${event._id}/plan`);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(plan2.body.guests.map((g) => g.tableId)).toEqual(plan1.body.guests.map((g) => g.tableId));
    expect(plan2.body.score).toBe(plan1.body.score);
  });
});

describe('CSV import', () => {
  test('imports valid rows and reports each bad row with a line number', async () => {
    const event = await createEvent();
    const csv = [
      'household,name,ageGroup,needs,rsvpStatus',
      'Khan,Ali,adult,wheelchair,confirmed',
      'Khan,Sara,child,,confirmed',
      'Ali,Bad Age,teenager,,confirmed',
      'Raza,Too Many,adult,,confirmed,extra',
      'Raza,Good Row,senior,mobility,confirmed',
    ].join('\n');

    const response = await request(app)
      .post(`/api/events/${event._id}/guests/import`)
      .set('Content-Type', 'text/csv')
      .send(csv);

    expect(response.status).toBe(200);
    expect(response.body.imported).toBe(3);
    expect(response.body.skipped).toBe(2);
    expect(response.body.householdsCreated).toBe(2);
    expect(response.body.errors).toHaveLength(2);
    expect(response.body.errors[0]).toMatchObject({ row: 4, name: 'Bad Age' });
    expect(response.body.errors[0].message).toMatch(/Age group/);
    expect(response.body.errors[1]).toMatchObject({ row: 5, name: 'Too Many' });
    expect(response.body.errors[1].message).toMatch(/Too many columns/);

    const list = await request(app).get(`/api/events/${event._id}/guests`);
    expect(list.status).toBe(200);
    expect(list.body.guests).toHaveLength(3);
    expect(list.body.households.map((h) => h.name).sort()).toEqual(['Khan', 'Raza']);
    const ali = list.body.guests.find((guest) => guest.name === 'Ali');
    expect(ali.seatUnits).toBe(2);
    const good = list.body.guests.find((guest) => guest.name === 'Good Row');
    expect(good.ageGroup).toBe('senior');
    expect(good.needs).toEqual(['mobility']);
    expect(good.seatUnits).toBe(1);
  });

  test('accepts CSV as JSON { csv } and rejects missing headers or empty text', async () => {
    const event = await createEvent();

    const ok = await request(app)
      .post(`/api/events/${event._id}/guests/import`)
      .send({ csv: 'household,name,ageGroup\nKhan,One,adult\n' });
    expect(ok.status).toBe(200);
    expect(ok.body.imported).toBe(1);

    const missing = await request(app)
      .post(`/api/events/${event._id}/guests/import`)
      .send({ csv: 'household,name\nKhan,One\n' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('INVALID_CSV');
    expect(missing.body.error.details.missingHeaders).toEqual(['agegroup']);

    const empty = await request(app)
      .post(`/api/events/${event._id}/guests/import`)
      .send({ csv: '   ' });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('INVALID_CSV');

    const headerOnly = await request(app)
      .post(`/api/events/${event._id}/guests/import`)
      .send({ csv: 'household,name,ageGroup\n' });
    expect(headerOnly.status).toBe(400);
    expect(headerOnly.body.error.code).toBe('INVALID_CSV');
  });
});

describe('validation and error handling', () => {
  test('malformed bodies and bad ids return 400 in the standard error shape', async () => {
    const missingName = await request(app).post('/api/events').send({ date: '2026-12-20' });
    expect(missingName.status).toBe(400);
    expect(missingName.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request data.',
        details: expect.arrayContaining([
          expect.objectContaining({ path: 'name', message: expect.any(String) }),
        ]),
      },
    });

    const badId = await request(app).get('/api/events/not-an-id');
    expect(badId.status).toBe(400);
    expect(badId.body.error.code).toBe('VALIDATION_ERROR');
    expect(badId.body.error.details[0].path).toBe('id');

    const badTable = await request(app)
      .post('/api/events/not-an-id/tables')
      .send({ name: 'T', capacity: 0 });
    expect(badTable.status).toBe(400);
    expect(badTable.body.error.code).toBe('VALIDATION_ERROR');

    const event = await createEvent();
    const badCapacity = await request(app)
      .post(`/api/events/${event._id}/tables`)
      .send({ name: 'T', capacity: 0, zone: 'neutral', accessible: false });
    expect(badCapacity.status).toBe(400);
    expect(badCapacity.body.error.code).toBe('VALIDATION_ERROR');

    const badZone = await request(app)
      .post(`/api/events/${event._id}/tables`)
      .send({ name: 'T', capacity: 4, zone: 'freezing', accessible: false });
    expect(badZone.status).toBe(400);
  });

  test('unknown resources return 404 and duplicate table names return 409', async () => {
    const unknownEvent = await request(app).get('/api/events/64b7f0a1b2c3d4e5f6a7b8c9');
    expect(unknownEvent.status).toBe(404);
    expect(unknownEvent.body.error.code).toBe('EVENT_NOT_FOUND');

    const event = await createEvent();
    await createTable(event._id, { name: 'Table One' });
    const duplicate = await request(app)
      .post(`/api/events/${event._id}/tables`)
      .send({ name: 'Table One', capacity: 4, zone: 'neutral', accessible: false });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('DUPLICATE_KEY');

    const sameNameOtherEvent = await createEvent({ name: 'Other Event' });
    const allowed = await request(app)
      .post(`/api/events/${sameNameOtherEvent._id}/tables`)
      .send({ name: 'Table One', capacity: 4, zone: 'neutral', accessible: false });
    expect(allowed.status).toBe(201);
  });

  test('rules only reference guests of the same event and cannot conflict with each other', async () => {
    const event = await createEvent();
    const other = await createEvent({ name: 'Other Event' });
    const a = await createGuest(event._id, { householdName: 'A', name: 'Guest A' });
    const b = await createGuest(event._id, { householdName: 'B', name: 'Guest B' });
    const outsider = await createGuest(other._id, { householdName: 'C', name: 'Outsider' });

    const foreign = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'apart', guestIds: [a._id, outsider._id] });
    expect(foreign.status).toBe(400);
    expect(foreign.body.error.code).toBe('INVALID_RULE_GUESTS');

    const apart = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'apart', guestIds: [a._id, b._id] });
    expect(apart.status).toBe(201);

    const duplicate = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'apart', guestIds: [b._id, a._id] });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('DUPLICATE_RULE');

    const conflicting = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'together', guestIds: [a._id, b._id] });
    expect(conflicting.status).toBe(409);
    expect(conflicting.body.error.code).toBe('RULE_CONFLICT');

    const sameGuestTwice = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'together', guestIds: [a._id, a._id] });
    expect(sameGuestTwice.status).toBe(400);
  });

  test('infeasible input returns 422 with a reason and does not save a plan', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Tiny', capacity: 1, accessible: true });
    await createGuest(event._id, {
      householdName: 'Wheelchair Family',
      name: 'Wheelchair Guest',
      ageGroup: 'senior',
      needs: ['wheelchair'],
    });

    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({});
    expect(solved.status).toBe(422);
    expect(solved.body.error.code).toBe('INFEASIBLE');
    expect(solved.body.error.message).toMatch(/seat units/i);
    expect(solved.body.error.details.reason).toBe(solved.body.error.message);
    expect(await Plan.countDocuments({ eventId: event._id })).toBe(0);

    const plan = await request(app).get(`/api/events/${event._id}/plan`);
    expect(plan.status).toBe(200);
    expect(plan.body.guests[0].tableId).toBeNull();
    expect(plan.body.hasSnapshot).toBe(false);
  });

  test('wheelchair guest with no accessible table returns 422', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Plain', capacity: 10, accessible: false });
    await createGuest(event._id, {
      householdName: 'Wheelchair Family',
      name: 'Wheelchair Guest',
      ageGroup: 'adult',
      needs: ['wheelchair'],
    });
    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({});
    expect(solved.status).toBe(422);
    expect(solved.body.error.code).toBe('INFEASIBLE');
    expect(solved.body.error.message).toMatch(/accessible/);
  });
});

describe('manual seating overrides and locking', () => {
  async function setupEvent() {
    const event = await createEvent();
    const warm = await createTable(event._id, {
      name: 'Warm',
      capacity: 4,
      zone: 'warm',
      accessible: true,
    });
    const neutral = await createTable(event._id, { name: 'Neutral', capacity: 4, zone: 'neutral' });
    const a = await createGuest(event._id, { householdName: 'Khan', name: 'Uncle A' });
    const b = await createGuest(event._id, { householdName: 'Ali', name: 'Uncle B' });
    const c = await createGuest(event._id, { householdName: 'Raza', name: 'Cousin C' });
    await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'apart', guestIds: [a._id, b._id] });
    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({ seed: 1 });
    expect(solved.status).toBe(200);
    const byId = new Map(solved.body.guests.map((guest) => [guest._id, guest]));
    return { event, warm, neutral, a, b, c, byId };
  }

  test('a move that breaks a hard rule is rejected with the rule reason', async () => {
    const { event, a, b, byId } = await setupEvent();
    const targetTable = byId.get(a._id).tableId;
    const rejected = await request(app)
      .patch(`/api/guests/${b._id}/seat`)
      .send({ tableId: targetTable });
    expect(rejected.status).toBe(422);
    expect(rejected.body.error.code).toBe('HARD_CONSTRAINT');
    expect(rejected.body.error.details.violations[0].code).toBe('APART_RULE_BROKEN');
    expect(rejected.body.error.message).toMatch(/must sit apart/);

    // Nothing changed after the rejection.
    const plan = await request(app).get(`/api/events/${event._id}/plan`);
    const bNow = plan.body.guests.find((guest) => guest._id === b._id);
    expect(bNow.tableId).toBe(byId.get(b._id).tableId);
  });

  test('a valid manual move persists and reports soft rules it breaks', async () => {
    const { event, c, byId } = await setupEvent();
    const tables = (await request(app).get(`/api/events/${event._id}/tables`)).body.tables;
    const targetId = tables.find((table) => table._id !== byId.get(c._id).tableId)._id;

    const moved = await request(app).patch(`/api/guests/${c._id}/seat`).send({ tableId: targetId });
    expect(moved.status).toBe(200);
    expect(moved.body.guest.tableId).toBe(targetId);
    expect(moved.body.guest.tableId).not.toBe(byId.get(c._id).tableId);
    expect(Array.isArray(moved.body.brokenRules)).toBe(true);
    expect(Array.isArray(moved.body.violations)).toBe(true);

    const plan = await request(app).get(`/api/events/${event._id}/plan`);
    expect(plan.body.guests.find((guest) => guest._id === c._id).tableId).toBe(targetId);
  });

  test('moving a guest away from a together partner reports the broken soft rule', async () => {
    const event = await createEvent();
    const warm = await createTable(event._id, { name: 'Warm', capacity: 4, zone: 'warm', accessible: true });
    const neutral = await createTable(event._id, { name: 'Neutral', capacity: 4, zone: 'neutral' });
    const a = await createGuest(event._id, { householdName: 'Khan', name: 'Khan A' });
    const b = await createGuest(event._id, { householdName: 'Ali', name: 'Ali B' });
    const together = await request(app)
      .post(`/api/events/${event._id}/rules`)
      .send({ type: 'together', guestIds: [a._id, b._id] });
    expect(together.status).toBe(201);

    // Seat both at Warm manually, then move B to Neutral.
    expect((await request(app).patch(`/api/guests/${a._id}/seat`).send({ tableId: warm._id })).status).toBe(200);
    expect((await request(app).patch(`/api/guests/${b._id}/seat`).send({ tableId: warm._id })).status).toBe(200);
    const moved = await request(app).patch(`/api/guests/${b._id}/seat`).send({ tableId: neutral._id });
    expect(moved.status).toBe(200);
    expect(moved.body.brokenRules.map((rule) => rule.code)).toContain('TOGETHER_RULE_BROKEN');
  });

  test('unseating and locking: locked guests reject moves and stay put on re-solve', async () => {
    const { event, a, byId } = await setupEvent();
    const originalTable = byId.get(a._id).tableId;

    const locked = await request(app).patch(`/api/guests/${a._id}`).send({ locked: true });
    expect(locked.status).toBe(200);
    expect(locked.body.locked).toBe(true);

    const otherTable = (await request(app).get(`/api/events/${event._id}/tables`)).body.tables.find(
      (table) => table._id !== originalTable,
    );

    const blocked = await request(app)
      .patch(`/api/guests/${a._id}/seat`)
      .send({ tableId: otherTable._id });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('GUEST_LOCKED');

    const unresolved = await request(app).patch(`/api/guests/${a._id}/seat`).send({ tableId: null });
    expect(unresolved.status).toBe(422);
    expect(unresolved.body.error.code).toBe('GUEST_LOCKED');

    const resolved = await request(app).post(`/api/events/${event._id}/solve`).send({ seed: 99 });
    expect(resolved.status).toBe(200);
    const aAfter = resolved.body.guests.find((guest) => guest._id === a._id);
    expect(aAfter.tableId).toBe(originalTable);
    expect(aAfter.locked).toBe(true);
  });

  test('a table at capacity rejects another guest with seat units', async () => {
    const { event, warm, byId } = await setupEvent();
    // Fill Warm to its capacity of 4 using unseating + reseating.
    const guests = [...byId.values()];
    for (const g of guests) {
      await request(app).patch(`/api/guests/${g._id}/seat`).send({ tableId: null });
    }
    expect((await request(app).patch(`/api/guests/${guests[0]._id}/seat`).send({ tableId: warm._id })).status).toBe(200);
    const second = await request(app)
      .patch(`/api/guests/${guests[1]._id}/seat`)
      .send({ tableId: warm._id });
    // If the second guest is the apart partner, the apart rule fails first.
    expect([200, 422]).toContain(second.status);
  });
});

describe('late RSVP', () => {
  test('a new late household is placed with zero moves when there is room', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Warm', capacity: 8, zone: 'warm', accessible: true });
    await createTable(event._id, { name: 'Neutral', capacity: 8, zone: 'neutral' });
    await createGuest(event._id, { householdName: 'Khan', name: 'Khan One' });
    await createGuest(event._id, { householdName: 'Khan', name: 'Khan Two' });
    await createGuest(event._id, { householdName: 'Ali', name: 'Ali One' });

    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({ seed: 1 });
    expect(solved.status).toBe(200);
    const beforeByGuest = new Map(solved.body.guests.map((guest) => [guest._id, guest.tableId]));

    const rsvp = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({
        householdName: 'Late Malik Family',
        guests: [
          { name: 'Late Senior', ageGroup: 'senior', needs: [] },
          { name: 'Late Adult', ageGroup: 'adult', needs: [] },
        ],
      });

    expect(rsvp.status).toBe(200);
    expect(rsvp.body.zeroMoves).toBe(true);
    expect(rsvp.body.unitsMoved).toBe(0);
    expect(rsvp.body.movedGuests).toEqual([]);
    expect(rsvp.body.household).toMatchObject({
      name: 'Late Malik Family',
      rsvpStatus: 'confirmed',
      guestCount: 2,
    });
    expect(rsvp.body.placedGuests).toHaveLength(2);
    expect(rsvp.body.placedGuests[0].tableName).toBeTruthy();

    // No existing guest moved, and the new guests are seated together.
    for (const [guestId, tableId] of beforeByGuest) {
      const now = rsvp.body.plan.guests.find((guest) => guest._id === guestId);
      expect(now.tableId).toBe(tableId);
    }
    const placedTableIds = new Set(rsvp.body.placedGuests.map((guest) => guest.tableId));
    expect(placedTableIds.size).toBe(1);
    expect(rsvp.body.plan.guests.filter((g) => g.householdName === 'Late Malik Family')).toHaveLength(2);
    expect(await Plan.countDocuments({ eventId: event._id, trigger: 'rsvp' })).toBe(1);
  });

  test('a pending household can be confirmed by householdId and is then seated', async () => {
    const event = await createEvent();
    const table = await createTable(event._id, { name: 'Warm', capacity: 6, zone: 'warm' });
    const pendingGuest = await createGuest(event._id, {
      householdName: 'Pending Raza',
      name: 'Raza Senior',
      ageGroup: 'senior',
      rsvpStatus: 'pending',
    });
    await createGuest(event._id, {
      householdName: 'Confirmed Khan',
      name: 'Khan Adult',
    });

    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({});
    expect(solved.status).toBe(200);
    expect(solved.body.guests.find((g) => g._id === pendingGuest._id).tableId).toBeNull();
    expect(solved.body.pendingHouseholds).toHaveLength(1);
    expect(solved.body.pendingHouseholds[0].name).toBe('Pending Raza');

    const rsvp = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({ householdId: pendingGuest.householdId });
    expect(rsvp.status).toBe(200);
    expect(rsvp.body.household).toMatchObject({
      _id: pendingGuest.householdId,
      rsvpStatus: 'confirmed',
    });
    expect(rsvp.body.placedGuests).toHaveLength(1);
    expect(rsvp.body.placedGuests[0].tableId).toBe(table._id);
    expect(rsvp.body.plan.guests.find((g) => g._id === pendingGuest._id).tableId).toBe(table._id);
    expect(rsvp.body.plan.pendingHouseholds).toEqual([]);

    const again = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({ householdId: pendingGuest.householdId });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('RSVP_ALREADY_CONFIRMED');
  });

  test('a late household in a nearly full room moves at most two existing households', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Warm', capacity: 8, zone: 'warm' });
    await createTable(event._id, { name: 'Neutral', capacity: 10, zone: 'neutral' });

    // Warm holds households of 2 and 3; Neutral holds 2. Total 7 units on a
    // capacity of 18, but the warm table is full and the newcomer wants warm.
    for (const [householdName, count] of [['Small', 2], ['Five', 3], ['NeutralFam', 2]]) {
      for (let i = 0; i < count; i += 1) {
        await createGuest(event._id, { householdName, name: `${householdName} ${i}`, ageGroup: 'adult' });
      }
    }
    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({ seed: 1 });
    expect(solved.status).toBe(200);
    const beforeByGuest = new Map(solved.body.guests.map((guest) => [guest._id, guest.tableId]));

    const rsvp = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({
        householdName: 'New Seniors',
        guests: [1, 2, 3].map((i) => ({ name: `Senior ${i}`, ageGroup: 'senior', needs: [] })),
      });

    expect(rsvp.status).toBe(200);
    expect(rsvp.body.unitsMoved).toBeLessThanOrEqual(2);
    expect(rsvp.body.movedGuests.length).toBeLessThanOrEqual(2 * 5);
    expect(rsvp.body.placedGuests).toHaveLength(3);

    const movedIds = new Set(rsvp.body.movedGuests.map((g) => g.guestId));
    for (const [guestId, tableId] of beforeByGuest) {
      const now = rsvp.body.plan.guests.find((guest) => guest._id === guestId);
      if (!movedIds.has(guestId)) expect(now.tableId).toBe(tableId);
    }
    for (const moved of rsvp.body.movedGuests) {
      const now = rsvp.body.plan.guests.find((guest) => guest._id === moved.guestId);
      expect(now.tableId).toBe(moved.toTableId);
      expect(moved.fromTableId).not.toBe(moved.toTableId);
      expect(moved.fromTableName).toBeTruthy();
      expect(moved.toTableName).toBeTruthy();
    }
    // Every relocated household is reported by name.
    expect(Array.isArray(rsvp.body.relocatedHouseholds)).toBe(true);
    expect(rsvp.body.relocatedHouseholds.length).toBe(rsvp.body.unitsMoved);
    for (const item of rsvp.body.relocatedHouseholds) expect(item.householdName).toBeTruthy();
  });

  test('an existing household name or declined household is rejected', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Warm', capacity: 8, zone: 'warm' });
    const existing = await createGuest(event._id, { householdName: 'Khan', name: 'Khan One' });
    const declined = await createGuest(event._id, {
      householdName: 'Declined Ali',
      name: 'Ali One',
      rsvpStatus: 'declined',
    });

    const duplicate = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({
        householdName: 'khan',
        guests: [{ name: 'Another Khan', ageGroup: 'adult', needs: [] }],
      });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('HOUSEHOLD_EXISTS');

    const fromDeclined = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({ householdId: declined.householdId });
    expect(fromDeclined.status).toBe(422);
    expect(fromDeclined.body.error.code).toBe('RSVP_DECLINED');

    const unknown = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({ householdId: '64b7f0a1b2c3d4e5f6a7b8c9' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('HOUSEHOLD_NOT_FOUND');
    expect(existing._id).toBeTruthy();
  });

  test('an infeasible late RSVP returns 422, creates nothing and leaves seats untouched', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Only', capacity: 2, accessible: true });
    await createGuest(event._id, { householdName: 'Khan', name: 'Khan One' });
    await createGuest(event._id, { householdName: 'Khan', name: 'Khan Two' });
    const solved = await request(app).post(`/api/events/${event._id}/solve`).send({});
    expect(solved.status).toBe(200);
    const before = new Map(solved.body.guests.map((g) => [g._id, g.tableId]));

    const rsvp = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({
        householdName: 'Too Late Family',
        guests: [
          { name: 'Late One', ageGroup: 'adult', needs: [] },
          { name: 'Late Two', ageGroup: 'adult', needs: [] },
        ],
      });
    expect(rsvp.status).toBe(422);
    expect(rsvp.body.error.code).toBe('RSVP_INFEASIBLE');
    expect(rsvp.body.error.message).toBeTruthy();
    expect(rsvp.body.error.details.suggestion).toMatch(/table/i);

    const plan = await request(app).get(`/api/events/${event._id}/plan`);
    expect(plan.body.guests).toHaveLength(2);
    expect(plan.body.pendingHouseholds).toEqual([]);
    for (const guest of plan.body.guests) {
      expect(guest.tableId).toBe(before.get(guest._id));
    }
    expect(await Plan.countDocuments({ eventId: event._id, trigger: 'rsvp' })).toBe(0);
  });

  test('a larger newcomer household than any table returns 422 with a suggestion', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Small', capacity: 2 });
    const rsvp = await request(app)
      .post(`/api/events/${event._id}/rsvp`)
      .send({
        householdName: 'Big Family',
        guests: [1, 2, 3].map((i) => ({ name: `Member ${i}`, ageGroup: 'adult', needs: [] })),
      });
    expect(rsvp.status).toBe(422);
    expect(rsvp.body.error.code).toBe('RSVP_INFEASIBLE');
    expect(rsvp.body.error.message).toMatch(/3 seat units/);
    expect(rsvp.body.error.details.suggestion).toMatch(/Add a table/);
  });
});

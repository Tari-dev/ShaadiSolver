import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const TEST_DB = process.env.TEST_DATABASE_NAME || `shaadi_seating_test_${process.pid}`;

function baseConfig() {
  if (process.env.DATABASE_URL) {
    const url = new URL(process.env.DATABASE_URL);
    return {
      host: url.hostname || '/var/run/postgresql',
      port: Number(url.port || 5432),
      user: decodeURIComponent(url.username || process.env.USER || 'postgres'),
      password: decodeURIComponent(url.password || ''),
    };
  }
  return {
    host: process.env.PGHOST || '/var/run/postgresql',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || process.env.USER,
    password: process.env.PGPASSWORD,
  };
}

function adminClient() {
  return new pg.Client({ ...baseConfig(), database: 'postgres' });
}

let handlers = {};
let db = null;

before(async () => {
  const admin = adminClient();
  await admin.connect();
  await admin.query(`drop database if exists "${TEST_DB}" with (force)`);
  await admin.query(`create database "${TEST_DB}"`);
  await admin.end();

  const base = baseConfig();
  process.env.PGHOST = base.host;
  process.env.PGPORT = String(base.port);
  process.env.PGUSER = base.user;
  if (base.password !== undefined) process.env.PGPASSWORD = base.password;
  process.env.PGDATABASE = TEST_DB;
  delete process.env.DATABASE_URL;
  delete process.env.AMPLIFY_BACKEND_BRANCH_ARN;
  delete process.env.AMPLIFY_BACKEND_URL;

  db = await import('../src/lib/db.js');
  const pool = await db.getPool();
  const dir = path.resolve(process.cwd(), 'migrations');
  const files = (await fs.readdir(dir)).filter((file) => file.endsWith('.sql')).sort();
  for (const file of files) {
    await pool.query(await fs.readFile(path.join(dir, file), 'utf8'));
  }

  handlers = {
    events: await import('../src/app/api/events/route.js'),
    event: await import('../src/app/api/events/[id]/route.js'),
    tables: await import('../src/app/api/events/[id]/tables/route.js'),
    table: await import('../src/app/api/tables/[id]/route.js'),
    guests: await import('../src/app/api/events/[id]/guests/route.js'),
    importGuests: await import('../src/app/api/events/[id]/guests/import/route.js'),
    guest: await import('../src/app/api/guests/[id]/route.js'),
    seat: await import('../src/app/api/guests/[id]/seat/route.js'),
    rules: await import('../src/app/api/events/[id]/rules/route.js'),
    rule: await import('../src/app/api/events/[id]/rules/[ruleId]/route.js'),
    solve: await import('../src/app/api/events/[id]/solve/route.js'),
    rsvp: await import('../src/app/api/events/[id]/rsvp/route.js'),
    plan: await import('../src/app/api/events/[id]/plan/route.js'),
  };
});

after(async () => {
  if (db) await db.closePool();
  const admin = adminClient();
  await admin.connect();
  await admin.query(`drop database if exists "${TEST_DB}" with (force)`);
  await admin.end();
});

beforeEach(async () => {
  await db.query('truncate public.events cascade');
});

const ROUTES = [
  { pattern: /^\/api\/events$/, handler: 'events', keys: [] },
  { pattern: /^\/api\/events\/([^/]+)$/, handler: 'event', keys: ['id'] },
  { pattern: /^\/api\/events\/([^/]+)\/tables$/, handler: 'tables', keys: ['id'] },
  { pattern: /^\/api\/tables\/([^/]+)$/, handler: 'table', keys: ['id'] },
  { pattern: /^\/api\/events\/([^/]+)\/guests\/import$/, handler: 'importGuests', keys: ['id'] },
  { pattern: /^\/api\/events\/([^/]+)\/guests$/, handler: 'guests', keys: ['id'] },
  { pattern: /^\/api\/guests\/([^/]+)\/seat$/, handler: 'seat', keys: ['id'] },
  { pattern: /^\/api\/guests\/([^/]+)$/, handler: 'guest', keys: ['id'] },
  { pattern: /^\/api\/events\/([^/]+)\/rules\/([^/]+)$/, handler: 'rule', keys: ['id', 'ruleId'] },
  { pattern: /^\/api\/events\/([^/]+)\/rules$/, handler: 'rules', keys: ['id'] },
  { pattern: /^\/api\/events\/([^/]+)\/solve$/, handler: 'solve', keys: ['id'] },
  { pattern: /^\/api\/events\/([^/]+)\/rsvp$/, handler: 'rsvp', keys: ['id'] },
  { pattern: /^\/api\/events\/([^/]+)\/plan$/, handler: 'plan', keys: ['id'] },
];

async function api(method, url, { body, raw, contentType } = {}) {
  const pathname = url.split('?')[0];
  const route = ROUTES.map((entry) => ({ entry, match: entry.pattern.exec(pathname) })).find((item) => item.match);
  assert.ok(route, `No handler for ${method} ${url}`);
  const mod = handlers[route.entry.handler];
  const fn = mod[method];
  assert.ok(fn, `No ${method} handler for ${url}`);
  const params = {};
  route.entry.keys.forEach((key, index) => {
    params[key] = decodeURIComponent(route.match[index + 1]);
  });

  const headers = {};
  let requestBody;
  if (raw !== undefined) {
    requestBody = raw;
    headers['content-type'] = contentType || 'text/csv';
  } else if (body !== undefined) {
    requestBody = JSON.stringify(body);
    headers['content-type'] = 'application/json';
  }
  const request = new Request(`http://localhost${url}`, { method, headers, body: requestBody });
  const response = await fn(request, { params: Promise.resolve(params) });
  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { status: response.status, body: parsed };
}

async function countPlans(eventId, trigger = null) {
  const result = trigger
    ? await db.query('select count(*)::int as count from public.plans where event_id = $1 and trigger_type = $2', [eventId, trigger])
    : await db.query('select count(*)::int as count from public.plans where event_id = $1', [eventId]);
  return result.rows[0].count;
}

async function createEvent(overrides = {}) {
  const response = await api('POST', '/api/events', {
    body: { name: 'Tariq & Zara Shaadi', date: '2026-12-20', ...overrides },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

async function createTable(eventId, overrides = {}) {
  const response = await api('POST', `/api/events/${eventId}/tables`, {
    body: { name: 'Table', capacity: 4, zone: 'neutral', accessible: false, ...overrides },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

async function createGuest(eventId, overrides = {}) {
  const response = await api('POST', `/api/events/${eventId}/guests`, {
    body: { householdName: 'Khan', name: 'Guest', ageGroup: 'adult', needs: [], ...overrides },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

describe('API happy path', () => {
  test('event, tables, guests, rules, solve and plan', async () => {
    const event = await createEvent();
    assert.match(event._id, /^[a-f0-9-]{36}$/);

    const warm = await createTable(event._id, { name: 'Warm Hall', capacity: 4, zone: 'warm', accessible: true });
    const neutral = await createTable(event._id, { name: 'Breeze', capacity: 4, zone: 'neutral' });

    const tariq = await createGuest(event._id, { householdName: 'Khan', name: 'Uncle Tariq', ageGroup: 'adult' });
    const ayesha = await createGuest(event._id, { householdName: 'Khan', name: 'Ayesha', ageGroup: 'adult' });
    const bilal = await createGuest(event._id, { householdName: 'Ali', name: 'Uncle Bilal', ageGroup: 'adult' });
    const sana = await createGuest(event._id, { householdName: 'Ali', name: 'Sana', ageGroup: 'child' });

    assert.equal(tariq.householdId, ayesha.householdId);
    assert.equal(bilal.householdId, sana.householdId);
    assert.notEqual(tariq.householdId, bilal.householdId);

    const apart = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'apart', guestIds: [tariq._id, bilal._id] },
    });
    assert.equal(apart.status, 201);

    const together = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'together', guestIds: [ayesha._id, sana._id] },
    });
    assert.equal(together.status, 201);

    const rulesList = await api('GET', `/api/events/${event._id}/rules`);
    assert.equal(rulesList.status, 200);
    assert.equal(rulesList.body.rules.length, 2);

    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: { seed: 7 } });
    assert.equal(solved.status, 200, JSON.stringify(solved.body));
    assert.equal(typeof solved.body.score, 'number');
    assert.ok(Array.isArray(solved.body.violations));
    assert.equal(solved.body.tables.length, 2);
    assert.equal(solved.body.stats.seatedGuests, 4);
    assert.equal(solved.body.stats.unseatedGuests, 0);
    assert.equal(solved.body.solve.seed, 7);

    const byGuest = new Map(solved.body.guests.map((guest) => [guest._id, guest]));
    assert.ok(byGuest.get(tariq._id).tableId);
    assert.notEqual(byGuest.get(tariq._id).tableId, byGuest.get(bilal._id).tableId);

    // The plan snapshot is saved and the current plan matches the solve result.
    assert.equal(await countPlans(event._id), 1);

    const plan = await api('GET', `/api/events/${event._id}/plan`);
    assert.equal(plan.status, 200);
    assert.equal(plan.body.score, solved.body.score);
    assert.deepEqual(plan.body.violations, solved.body.violations);
    assert.equal(plan.body.hasSnapshot, true);
    const warmPlan = plan.body.tables.find((table) => table._id === warm._id);
    const neutralPlan = plan.body.tables.find((table) => table._id === neutral._id);
    assert.equal(warmPlan.seatUnitsUsed + neutralPlan.seatUnitsUsed, 4);
  });

  test('an empty event solves to an empty plan', async () => {
    const event = await createEvent();
    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: {} });
    assert.equal(solved.status, 200);
    assert.equal(solved.body.stats.activeGuests, 0);
    assert.equal(solved.body.score, 0);
    assert.deepEqual(solved.body.violations, []);
  });

  test('solving is deterministic for the same seed', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Warm', capacity: 6, zone: 'warm', accessible: true });
    await createTable(event._id, { name: 'Cool', capacity: 6, zone: 'draughty' });
    const householdNames = ['Khan', 'Ali', 'Raza', 'Iqbal'];
    for (const [index, householdName] of householdNames.entries()) {
      await createGuest(event._id, { householdName, name: `${householdName} Senior`, ageGroup: 'senior' });
      await createGuest(event._id, { householdName, name: `${householdName} Adult ${index}`, ageGroup: 'adult' });
    }
    const first = await api('POST', `/api/events/${event._id}/solve`, { body: { seed: 42 } });
    const plan1 = await api('GET', `/api/events/${event._id}/plan`);
    const second = await api('POST', `/api/events/${event._id}/solve`, { body: { seed: 42 } });
    const plan2 = await api('GET', `/api/events/${event._id}/plan`);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(plan2.body.guests.map((g) => g.tableId), plan1.body.guests.map((g) => g.tableId));
    assert.equal(plan2.body.score, plan1.body.score);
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

    const response = await api('POST', `/api/events/${event._id}/guests/import`, { raw: csv, contentType: 'text/csv' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.imported, 3);
    assert.equal(response.body.skipped, 2);
    assert.equal(response.body.householdsCreated, 2);
    assert.equal(response.body.errors.length, 2);
    assert.equal(response.body.errors[0].row, 4);
    assert.equal(response.body.errors[0].name, 'Bad Age');
    assert.match(response.body.errors[0].message, /Age group/);
    assert.equal(response.body.errors[1].row, 5);
    assert.equal(response.body.errors[1].name, 'Too Many');
    assert.match(response.body.errors[1].message, /Too many columns/);

    const list = await api('GET', `/api/events/${event._id}/guests`);
    assert.equal(list.status, 200);
    assert.equal(list.body.guests.length, 3);
    assert.deepEqual(list.body.households.map((h) => h.name).sort(), ['Khan', 'Raza']);
    const ali = list.body.guests.find((guest) => guest.name === 'Ali');
    assert.equal(ali.seatUnits, 2);
    const good = list.body.guests.find((guest) => guest.name === 'Good Row');
    assert.equal(good.ageGroup, 'senior');
    assert.deepEqual(good.needs, ['mobility']);
    assert.equal(good.seatUnits, 1);
  });

  test('accepts CSV as JSON { csv } and rejects missing headers or empty text', async () => {
    const event = await createEvent();

    const ok = await api('POST', `/api/events/${event._id}/guests/import`, {
      body: { csv: 'household,name,ageGroup\nKhan,One,adult\n' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.imported, 1);

    const missing = await api('POST', `/api/events/${event._id}/guests/import`, {
      body: { csv: 'household,name\nKhan,One\n' },
    });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, 'INVALID_CSV');
    assert.deepEqual(missing.body.error.details.missingHeaders, ['agegroup']);

    const empty = await api('POST', `/api/events/${event._id}/guests/import`, { body: { csv: '   ' } });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.code, 'INVALID_CSV');

    const headerOnly = await api('POST', `/api/events/${event._id}/guests/import`, {
      body: { csv: 'household,name,ageGroup\n' },
    });
    assert.equal(headerOnly.status, 400);
    assert.equal(headerOnly.body.error.code, 'INVALID_CSV');
  });
});

describe('validation and error handling', () => {
  test('malformed bodies and bad ids return 400 in the standard error shape', async () => {
    const missingName = await api('POST', '/api/events', { body: { date: '2026-12-20' } });
    assert.equal(missingName.status, 400);
    assert.equal(missingName.body.error.code, 'VALIDATION_ERROR');
    assert.equal(missingName.body.error.message, 'Invalid request data.');
    assert.ok(missingName.body.error.details.some((detail) => detail.path === 'name' && typeof detail.message === 'string'));

    const badId = await api('GET', '/api/events/not-an-id');
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error.code, 'VALIDATION_ERROR');
    assert.equal(badId.body.error.details[0].path, 'id');

    const badTable = await api('POST', '/api/events/not-an-id/tables', { body: { name: 'T', capacity: 0 } });
    assert.equal(badTable.status, 400);
    assert.equal(badTable.body.error.code, 'VALIDATION_ERROR');

    const malformed = await api('POST', '/api/events', { raw: '{bad json', contentType: 'application/json' });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.body.error.code, 'MALFORMED_JSON');

    const event = await createEvent();
    const badCapacity = await api('POST', `/api/events/${event._id}/tables`, {
      body: { name: 'T', capacity: 0, zone: 'neutral', accessible: false },
    });
    assert.equal(badCapacity.status, 400);
    assert.equal(badCapacity.body.error.code, 'VALIDATION_ERROR');

    const badZone = await api('POST', `/api/events/${event._id}/tables`, {
      body: { name: 'T', capacity: 4, zone: 'freezing', accessible: false },
    });
    assert.equal(badZone.status, 400);
  });

  test('unknown resources return 404 and duplicate table names return 409', async () => {
    const unknownEvent = await api('GET', '/api/events/00000000-0000-4000-8000-000000000000');
    assert.equal(unknownEvent.status, 404);
    assert.equal(unknownEvent.body.error.code, 'EVENT_NOT_FOUND');

    const event = await createEvent();
    await createTable(event._id, { name: 'Table One' });
    const duplicate = await api('POST', `/api/events/${event._id}/tables`, {
      body: { name: 'Table One', capacity: 4, zone: 'neutral', accessible: false },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'DUPLICATE_KEY');

    const sameNameOtherEvent = await createEvent({ name: 'Other Event' });
    const allowed = await api('POST', `/api/events/${sameNameOtherEvent._id}/tables`, {
      body: { name: 'Table One', capacity: 4, zone: 'neutral', accessible: false },
    });
    assert.equal(allowed.status, 201);
  });

  test('rules only reference guests of the same event and cannot conflict with each other', async () => {
    const event = await createEvent();
    const other = await createEvent({ name: 'Other Event' });
    const a = await createGuest(event._id, { householdName: 'A', name: 'Guest A' });
    const b = await createGuest(event._id, { householdName: 'B', name: 'Guest B' });
    const outsider = await createGuest(other._id, { householdName: 'C', name: 'Outsider' });

    const foreign = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'apart', guestIds: [a._id, outsider._id] },
    });
    assert.equal(foreign.status, 400);
    assert.equal(foreign.body.error.code, 'INVALID_RULE_GUESTS');

    const apart = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'apart', guestIds: [a._id, b._id] },
    });
    assert.equal(apart.status, 201);

    const duplicate = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'apart', guestIds: [b._id, a._id] },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'DUPLICATE_RULE');

    const conflicting = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'together', guestIds: [a._id, b._id] },
    });
    assert.equal(conflicting.status, 409);
    assert.equal(conflicting.body.error.code, 'RULE_CONFLICT');

    const sameGuestTwice = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'together', guestIds: [a._id, a._id] },
    });
    assert.equal(sameGuestTwice.status, 400);

    const deleted = await api('DELETE', `/api/events/${event._id}/rules/${apart.body._id}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.deletedId, apart.body._id);
    const afterDelete = await api('GET', `/api/events/${event._id}/rules`);
    assert.equal(afterDelete.body.rules.length, 0);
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

    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: {} });
    assert.equal(solved.status, 422);
    assert.equal(solved.body.error.code, 'INFEASIBLE');
    assert.match(solved.body.error.message, /seat units/i);
    assert.equal(solved.body.error.details.reason, solved.body.error.message);
    assert.equal(await countPlans(event._id), 0);

    const plan = await api('GET', `/api/events/${event._id}/plan`);
    assert.equal(plan.status, 200);
    assert.equal(plan.body.guests[0].tableId, null);
    assert.equal(plan.body.hasSnapshot, false);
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
    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: {} });
    assert.equal(solved.status, 422);
    assert.equal(solved.body.error.code, 'INFEASIBLE');
    assert.match(solved.body.error.message, /accessible/);
  });

  test('table capacity and accessibility edits are guarded', async () => {
    const event = await createEvent();
    const table = await createTable(event._id, { name: 'Accessible', capacity: 2, accessible: true });
    await createGuest(event._id, { householdName: 'Wheel', name: 'Wheelchair Guest', needs: ['wheelchair'] });
    await api('POST', `/api/events/${event._id}/solve`, { body: {} });

    const shrink = await api('PATCH', `/api/tables/${table._id}`, { body: { capacity: 1 } });
    assert.equal(shrink.status, 422);
    assert.equal(shrink.body.error.code, 'CAPACITY_BELOW_OCCUPANCY');

    const inaccessible = await api('PATCH', `/api/tables/${table._id}`, { body: { accessible: false } });
    assert.equal(inaccessible.status, 422);
    assert.equal(inaccessible.body.error.code, 'ACCESSIBLE_TABLE_REQUIRED');

    const renamed = await api('PATCH', `/api/tables/${table._id}`, { body: { name: 'Renamed' } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.name, 'Renamed');

    const removed = await api('DELETE', `/api/tables/${table._id}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.unseatedGuestIds.length, 1);
  });
});

describe('manual seating overrides and locking', () => {
  async function setupEvent() {
    const event = await createEvent();
    const warm = await createTable(event._id, { name: 'Warm', capacity: 4, zone: 'warm', accessible: true });
    const neutral = await createTable(event._id, { name: 'Neutral', capacity: 4, zone: 'neutral' });
    const a = await createGuest(event._id, { householdName: 'Khan', name: 'Uncle A' });
    const b = await createGuest(event._id, { householdName: 'Ali', name: 'Uncle B' });
    const c = await createGuest(event._id, { householdName: 'Raza', name: 'Cousin C' });
    await api('POST', `/api/events/${event._id}/rules`, { body: { type: 'apart', guestIds: [a._id, b._id] } });
    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: { seed: 1 } });
    assert.equal(solved.status, 200);
    const byId = new Map(solved.body.guests.map((guest) => [guest._id, guest]));
    return { event, warm, neutral, a, b, c, byId };
  }

  test('a move that breaks a hard rule is rejected with the rule reason', async () => {
    const { event, a, b, byId } = await setupEvent();
    const targetTable = byId.get(a._id).tableId;
    const rejected = await api('PATCH', `/api/guests/${b._id}/seat`, { body: { tableId: targetTable } });
    assert.equal(rejected.status, 422);
    assert.equal(rejected.body.error.code, 'HARD_CONSTRAINT');
    assert.equal(rejected.body.error.details.violations[0].code, 'APART_RULE_BROKEN');
    assert.match(rejected.body.error.message, /must sit apart/);

    const plan = await api('GET', `/api/events/${event._id}/plan`);
    const bNow = plan.body.guests.find((guest) => guest._id === b._id);
    assert.equal(bNow.tableId, byId.get(b._id).tableId);
  });

  test('a valid manual move persists and reports soft rules it breaks', async () => {
    const { event, c, byId } = await setupEvent();
    const tables = (await api('GET', `/api/events/${event._id}/tables`)).body.tables;
    const targetId = tables.find((table) => table._id !== byId.get(c._id).tableId)._id;

    const moved = await api('PATCH', `/api/guests/${c._id}/seat`, { body: { tableId: targetId } });
    assert.equal(moved.status, 200);
    assert.equal(moved.body.guest.tableId, targetId);
    assert.notEqual(moved.body.guest.tableId, byId.get(c._id).tableId);
    assert.ok(Array.isArray(moved.body.brokenRules));
    assert.ok(Array.isArray(moved.body.violations));

    const plan = await api('GET', `/api/events/${event._id}/plan`);
    assert.equal(plan.body.guests.find((guest) => guest._id === c._id).tableId, targetId);
  });

  test('moving a guest away from a together partner reports the broken soft rule', async () => {
    const event = await createEvent();
    const warm = await createTable(event._id, { name: 'Warm', capacity: 4, zone: 'warm', accessible: true });
    const neutral = await createTable(event._id, { name: 'Neutral', capacity: 4, zone: 'neutral' });
    const a = await createGuest(event._id, { householdName: 'Khan', name: 'Khan A' });
    const b = await createGuest(event._id, { householdName: 'Ali', name: 'Ali B' });
    const together = await api('POST', `/api/events/${event._id}/rules`, {
      body: { type: 'together', guestIds: [a._id, b._id] },
    });
    assert.equal(together.status, 201);

    assert.equal((await api('PATCH', `/api/guests/${a._id}/seat`, { body: { tableId: warm._id } })).status, 200);
    assert.equal((await api('PATCH', `/api/guests/${b._id}/seat`, { body: { tableId: warm._id } })).status, 200);
    const moved = await api('PATCH', `/api/guests/${b._id}/seat`, { body: { tableId: neutral._id } });
    assert.equal(moved.status, 200);
    assert.ok(moved.body.brokenRules.map((rule) => rule.code).includes('TOGETHER_RULE_BROKEN'));
  });

  test('unseating and locking: locked guests reject moves and stay put on re-solve', async () => {
    const { event, a, byId } = await setupEvent();
    const originalTable = byId.get(a._id).tableId;

    const locked = await api('PATCH', `/api/guests/${a._id}`, { body: { locked: true } });
    assert.equal(locked.status, 200);
    assert.equal(locked.body.locked, true);

    const otherTable = (await api('GET', `/api/events/${event._id}/tables`)).body.tables.find(
      (table) => table._id !== originalTable,
    );

    const blocked = await api('PATCH', `/api/guests/${a._id}/seat`, { body: { tableId: otherTable._id } });
    assert.equal(blocked.status, 422);
    assert.equal(blocked.body.error.code, 'GUEST_LOCKED');

    const unresolved = await api('PATCH', `/api/guests/${a._id}/seat`, { body: { tableId: null } });
    assert.equal(unresolved.status, 422);
    assert.equal(unresolved.body.error.code, 'GUEST_LOCKED');

    const resolved = await api('POST', `/api/events/${event._id}/solve`, { body: { seed: 99 } });
    assert.equal(resolved.status, 200);
    const aAfter = resolved.body.guests.find((guest) => guest._id === a._id);
    assert.equal(aAfter.tableId, originalTable);
    assert.equal(aAfter.locked, true);

    const deleted = await api('DELETE', `/api/guests/${a._id}`);
    assert.equal(deleted.status, 200);
    const list = await api('GET', `/api/events/${event._id}/guests`);
    assert.equal(list.body.guests.some((guest) => guest._id === a._id), false);
    // The apart rule lost a guest, so it is dropped rather than left dangling.
    const rules = await api('GET', `/api/events/${event._id}/rules`);
    assert.equal(rules.body.rules.length, 0);
  });

  test('a table at capacity rejects another guest with seat units', async () => {
    const event = await createEvent();
    const table = await createTable(event._id, { name: 'Tiny', capacity: 2, accessible: true });
    const sitting = await createGuest(event._id, { householdName: 'Khan', name: 'Sitting' });
    const extra = await createGuest(event._id, { householdName: 'Ali', name: 'Extra' });
    const wheel = await createGuest(event._id, {
      householdName: 'Raza',
      name: 'Wheelchair Guest',
      needs: ['wheelchair'],
    });
    assert.equal((await api('PATCH', `/api/guests/${sitting._id}/seat`, { body: { tableId: table._id } })).status, 200);
    // The wheelchair guest needs two seat units; only one is left.
    const rejected = await api('PATCH', `/api/guests/${wheel._id}/seat`, { body: { tableId: table._id } });
    assert.equal(rejected.status, 422);
    assert.equal(rejected.body.error.details.violations[0].code, 'CAPACITY_EXCEEDED');
    // Another single-seat guest fills the second seat exactly.
    const filled = await api('PATCH', `/api/guests/${extra._id}/seat`, { body: { tableId: table._id } });
    assert.equal(filled.status, 200);
    const plan = await api('GET', `/api/events/${event._id}/plan`);
    const planTable = plan.body.tables.find((item) => item._id === table._id);
    assert.equal(planTable.seatUnitsUsed, 2);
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

    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: { seed: 1 } });
    assert.equal(solved.status, 200);
    const beforeByGuest = new Map(solved.body.guests.map((guest) => [guest._id, guest.tableId]));

    const rsvp = await api('POST', `/api/events/${event._id}/rsvp`, {
      body: {
        householdName: 'Late Malik Family',
        guests: [
          { name: 'Late Senior', ageGroup: 'senior', needs: [] },
          { name: 'Late Adult', ageGroup: 'adult', needs: [] },
        ],
      },
    });

    assert.equal(rsvp.status, 200, JSON.stringify(rsvp.body));
    assert.equal(rsvp.body.zeroMoves, true);
    assert.equal(rsvp.body.unitsMoved, 0);
    assert.deepEqual(rsvp.body.movedGuests, []);
    assert.equal(rsvp.body.household.name, 'Late Malik Family');
    assert.equal(rsvp.body.household.rsvpStatus, 'confirmed');
    assert.equal(rsvp.body.household.guestCount, 2);
    assert.equal(rsvp.body.placedGuests.length, 2);
    assert.ok(rsvp.body.placedGuests[0].tableName);

    for (const [guestId, tableId] of beforeByGuest) {
      const now = rsvp.body.plan.guests.find((guest) => guest._id === guestId);
      assert.equal(now.tableId, tableId);
    }
    const placedTableIds = new Set(rsvp.body.placedGuests.map((guest) => guest.tableId));
    assert.equal(placedTableIds.size, 1);
    assert.equal(rsvp.body.plan.guests.filter((g) => g.householdName === 'Late Malik Family').length, 2);
    assert.equal(await countPlans(event._id, 'rsvp'), 1);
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
    await createGuest(event._id, { householdName: 'Confirmed Khan', name: 'Khan Adult' });

    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: {} });
    assert.equal(solved.status, 200);
    assert.equal(solved.body.guests.find((g) => g._id === pendingGuest._id).tableId, null);
    assert.equal(solved.body.pendingHouseholds.length, 1);
    assert.equal(solved.body.pendingHouseholds[0].name, 'Pending Raza');

    const rsvp = await api('POST', `/api/events/${event._id}/rsvp`, { body: { householdId: pendingGuest.householdId } });
    assert.equal(rsvp.status, 200, JSON.stringify(rsvp.body));
    assert.equal(rsvp.body.household._id, pendingGuest.householdId);
    assert.equal(rsvp.body.household.rsvpStatus, 'confirmed');
    assert.equal(rsvp.body.placedGuests.length, 1);
    assert.equal(rsvp.body.placedGuests[0].tableId, table._id);
    assert.equal(rsvp.body.plan.guests.find((g) => g._id === pendingGuest._id).tableId, table._id);
    assert.deepEqual(rsvp.body.plan.pendingHouseholds, []);

    const again = await api('POST', `/api/events/${event._id}/rsvp`, { body: { householdId: pendingGuest.householdId } });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'RSVP_ALREADY_CONFIRMED');
  });

  test('a late household in a nearly full room moves at most two existing households', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Warm', capacity: 8, zone: 'warm' });
    await createTable(event._id, { name: 'Neutral', capacity: 10, zone: 'neutral' });

    for (const [householdName, count] of [['Small', 2], ['Five', 3], ['NeutralFam', 2]]) {
      for (let i = 0; i < count; i += 1) {
        await createGuest(event._id, { householdName, name: `${householdName} ${i}`, ageGroup: 'adult' });
      }
    }
    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: { seed: 1 } });
    assert.equal(solved.status, 200);
    const beforeByGuest = new Map(solved.body.guests.map((guest) => [guest._id, guest.tableId]));

    const rsvp = await api('POST', `/api/events/${event._id}/rsvp`, {
      body: {
        householdName: 'New Seniors',
        guests: [1, 2, 3].map((i) => ({ name: `Senior ${i}`, ageGroup: 'senior', needs: [] })),
      },
    });

    assert.equal(rsvp.status, 200, JSON.stringify(rsvp.body));
    assert.ok(rsvp.body.unitsMoved <= 2);
    assert.ok(rsvp.body.movedGuests.length <= 2 * 5);
    assert.equal(rsvp.body.placedGuests.length, 3);

    const movedIds = new Set(rsvp.body.movedGuests.map((g) => g.guestId));
    for (const [guestId, tableId] of beforeByGuest) {
      const now = rsvp.body.plan.guests.find((guest) => guest._id === guestId);
      if (!movedIds.has(guestId)) assert.equal(now.tableId, tableId);
    }
    for (const moved of rsvp.body.movedGuests) {
      const now = rsvp.body.plan.guests.find((guest) => guest._id === moved.guestId);
      assert.equal(now.tableId, moved.toTableId);
      assert.notEqual(moved.fromTableId, moved.toTableId);
      assert.ok(moved.fromTableName);
      assert.ok(moved.toTableName);
    }
    assert.ok(Array.isArray(rsvp.body.relocatedHouseholds));
    assert.equal(rsvp.body.relocatedHouseholds.length, rsvp.body.unitsMoved);
    for (const item of rsvp.body.relocatedHouseholds) assert.ok(item.householdName);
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

    const duplicate = await api('POST', `/api/events/${event._id}/rsvp`, {
      body: { householdName: 'khan', guests: [{ name: 'Another Khan', ageGroup: 'adult', needs: [] }] },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'HOUSEHOLD_EXISTS');

    const fromDeclined = await api('POST', `/api/events/${event._id}/rsvp`, {
      body: { householdId: declined.householdId },
    });
    assert.equal(fromDeclined.status, 422);
    assert.equal(fromDeclined.body.error.code, 'RSVP_DECLINED');

    const unknown = await api('POST', `/api/events/${event._id}/rsvp`, {
      body: { householdId: '00000000-0000-4000-8000-000000000000' },
    });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.error.code, 'HOUSEHOLD_NOT_FOUND');
    assert.ok(existing._id);
  });

  test('an infeasible late RSVP returns 422, creates nothing and leaves seats untouched', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Only', capacity: 2, accessible: true });
    await createGuest(event._id, { householdName: 'Khan', name: 'Khan One' });
    await createGuest(event._id, { householdName: 'Khan', name: 'Khan Two' });
    const solved = await api('POST', `/api/events/${event._id}/solve`, { body: {} });
    assert.equal(solved.status, 200);
    const before = new Map(solved.body.guests.map((g) => [g._id, g.tableId]));

    const rsvp = await api('POST', `/api/events/${event._id}/rsvp`, {
      body: {
        householdName: 'Too Late Family',
        guests: [
          { name: 'Late One', ageGroup: 'adult', needs: [] },
          { name: 'Late Two', ageGroup: 'adult', needs: [] },
        ],
      },
    });
    assert.equal(rsvp.status, 422);
    assert.equal(rsvp.body.error.code, 'RSVP_INFEASIBLE');
    assert.ok(rsvp.body.error.message);
    assert.match(rsvp.body.error.details.suggestion, /table/i);

    const plan = await api('GET', `/api/events/${event._id}/plan`);
    assert.equal(plan.body.guests.length, 2);
    assert.deepEqual(plan.body.pendingHouseholds, []);
    for (const guest of plan.body.guests) {
      assert.equal(guest.tableId, before.get(guest._id));
    }
    assert.equal(await countPlans(event._id, 'rsvp'), 0);
  });

  test('a larger newcomer household than any table returns 422 with a suggestion', async () => {
    const event = await createEvent();
    await createTable(event._id, { name: 'Small', capacity: 2 });
    const rsvp = await api('POST', `/api/events/${event._id}/rsvp`, {
      body: {
        householdName: 'Big Family',
        guests: [1, 2, 3].map((i) => ({ name: `Member ${i}`, ageGroup: 'adult', needs: [] })),
      },
    });
    assert.equal(rsvp.status, 422);
    assert.equal(rsvp.body.error.code, 'RSVP_INFEASIBLE');
    assert.match(rsvp.body.error.message, /3 seat units/);
    assert.match(rsvp.body.error.details.suggestion, /Add a table/);
  });
});

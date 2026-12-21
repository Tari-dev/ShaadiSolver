/**
 * Seed demo data for Shaadi Seating Solver.
 *
 * Creates (or replaces) a single demo event with 400 invited guests across
 * ~90 households, 36 tables, apart/together rules, two pending households for
 * the late-RSVP flow, and a declined household. The event is solved once so the
 * board opens with a populated, explained plan.
 *
 * Usage: npm run seed
 */
import { loadEnv } from './loadEnv.mjs';

loadEnv();

const { query, withTransaction, closePool } = await import('../src/lib/db.js');
const { runSolve } = await import('../src/lib/services/planService.js');

const EVENT_NAME = 'Ayesha & Hamza — Winter Shaadi';
const EVENT_DATE = new Date('2027-02-20T12:00:00.000Z');
const TOTAL_GUESTS = 400;
const TABLE_COUNT = 36;
const TABLE_CAPACITY = 12;

const FIRST_NAMES = [
  'Ayesha', 'Hamza', 'Fatima', 'Ali', 'Zainab', 'Omar', 'Mariam', 'Usman',
  'Sana', 'Bilal', 'Hina', 'Tariq', 'Nadia', 'Imran', 'Rabia', 'Faisal',
  'Sara', 'Kamran', 'Mehwish', 'Danish', 'Farah', 'Salman', 'Anaya', 'Rehan',
  'Iqra', 'Junaid', 'Mahnoor', 'Shahid', 'Sidra', 'Waleed', 'Areeba', 'Hassan',
  'Laiba', 'Talha', 'Noor', 'Arslan', 'Hira', 'Saad', 'Iman', 'Yasir',
  'Komal', 'Zeeshan', 'Aiman', 'Rizwan', 'Seher', 'Nabeel', 'Aiza', 'Shayan',
];

const SURNAMES = [
  'Khan', 'Ahmed', 'Hussain', 'Sheikh', 'Qureshi', 'Malik', 'Siddiqui', 'Raza',
  'Mirza', 'Chaudhry', 'Ansari', 'Baig', 'Farooqui', 'Kazmi', 'Naqvi', 'Syed',
  'Paracha', 'Memon', 'Lodhi', 'Butt', 'Dar', 'Abbasi', 'Javed', 'Iqbal',
];

const HOUSEHOLD_SIZE_CYCLE = [4, 3, 5, 2, 6, 4, 3, 5, 2, 4, 7, 3, 4, 2, 5, 3, 6, 4];

/** Small deterministic PRNG so every seed run produces the same event. */
function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(random, list) {
  return list[Math.floor(random() * list.length)];
}

function buildHouseholdSizes(total) {
  const sizes = [];
  let remaining = total;
  let index = 0;
  while (remaining > 0) {
    const next = HOUSEHOLD_SIZE_CYCLE[index % HOUSEHOLD_SIZE_CYCLE.length];
    const size = remaining <= 7 ? remaining : Math.min(next, remaining - 2);
    sizes.push(size);
    remaining -= size;
    index += 1;
  }
  return sizes;
}

/** Deterministic valid UUIDs so the demo (and its score) is identical everywhere. */
function idFactory(prefix) {
  let counter = 0;
  return () => `${prefix}${String(++counter).padStart(12, '0')}`;
}

export function buildEventData() {
  const random = mulberry32(20261220);
  const nextHouseholdId = idFactory('00000000-0000-4000-8001-');
  const nextGuestId = idFactory('00000000-0000-4000-8002-');
  const nextTableId = idFactory('00000000-0000-4000-8003-');
  const nextRuleId = idFactory('00000000-0000-4000-8004-');
  const eventId = '00000000-0000-4000-8000-000000000001';
  const usedGuestNames = new Set();
  const usedHouseholdNames = new Set();

  const sizes = buildHouseholdSizes(TOTAL_GUESTS);
  const households = [];
  const guests = [];

  const nextGuestName = (surname) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const fullName = `${pick(random, FIRST_NAMES)} ${surname}`;
      if (!usedGuestNames.has(fullName)) {
        usedGuestNames.add(fullName);
        return fullName;
      }
    }
    const fallback = `${pick(random, FIRST_NAMES)} ${surname} ${guests.length + 1}`;
    usedGuestNames.add(fallback);
    return fallback;
  };

  sizes.forEach((size, householdIndex) => {
    const householdId = nextHouseholdId();
    const surname = SURNAMES[(householdIndex * 5 + Math.floor(random() * SURNAMES.length)) % SURNAMES.length];
    const members = [];
    let hasWheelchair = false;

    // Mix household types so the demo exercises warm-zone priority rules:
    // elderly households, families with several children, and adult groups.
    const isSeniorHousehold = householdIndex % 13 === 5 || householdIndex % 13 === 11;
    const isChildFamily = !isSeniorHousehold && householdIndex % 7 === 3;

    for (let memberIndex = 0; memberIndex < size; memberIndex += 1) {
      const name = nextGuestName(surname);
      let ageGroup = 'adult';
      if (isSeniorHousehold) ageGroup = 'senior';
      else if (isChildFamily && memberIndex > 0) ageGroup = 'child';

      const needs = [];
      const needRoll = random();
      if (!hasWheelchair && needRoll < 0.035) {
        needs.push('wheelchair');
        hasWheelchair = true;
      } else if (needRoll > 0.94) {
        needs.push('mobility');
      }

      members.push({ name, ageGroup, needs });
    }

    const headName = members[0].name;
    let householdName = size === 1 ? headName : `The ${headName} Family`;
    if (usedHouseholdNames.has(householdName)) {
      let suffix = 2;
      while (usedHouseholdNames.has(`${householdName} ${suffix}`)) suffix += 1;
      householdName = `${householdName} ${suffix}`;
    }
    usedHouseholdNames.add(householdName);

    households.push({
      id: householdId,
      eventId,
      name: householdName,
      rsvpStatus: 'confirmed',
      rsvpAt: new Date(EVENT_DATE.getTime() - 30 * 24 * 60 * 60 * 1000),
    });

    for (const member of members) {
      guests.push({
        id: nextGuestId(),
        eventId,
        householdId,
        name: member.name,
        ageGroup: member.ageGroup,
        needs: member.needs,
        seatUnits: member.needs.includes('wheelchair') ? 2 : 1,
        tableId: null,
        locked: false,
      });
    }
  });

  // Two pending households and one declined household at the tail of the list.
  const pendingIndexes = [households.length - 2, households.length - 3];
  households[households.length - 1].rsvpStatus = 'declined';
  households[households.length - 1].rsvpAt = new Date(EVENT_DATE.getTime() - 20 * 24 * 60 * 60 * 1000);
  for (const index of pendingIndexes) {
    households[index].rsvpStatus = 'pending';
    households[index].rsvpAt = null;
  }

  const householdById = new Map(households.map((household) => [household.id, household]));
  const isConfirmedGuest = (guest) => householdById.get(guest.householdId).rsvpStatus === 'confirmed';

  // Apart rule: the two uncles, chosen from two different confirmed households.
  const confirmedGuests = guests.filter(isConfirmedGuest);
  const confirmedByHousehold = new Map();
  for (const guest of confirmedGuests) {
    const key = guest.householdId;
    if (!confirmedByHousehold.has(key)) confirmedByHousehold.set(key, []);
    confirmedByHousehold.get(key).push(guest);
  }
  const multiMemberHouseholds = [...confirmedByHousehold.values()].filter((members) => members.length >= 2);
  const apartGuestA = multiMemberHouseholds[0][0];
  const apartGuestB = multiMemberHouseholds[Math.floor(multiMemberHouseholds.length / 2)][0];

  const reserved = new Set([apartGuestA.id, apartGuestB.id]);
  const rules = [
    {
      id: nextRuleId(),
      eventId,
      type: 'apart',
      guestIds: [apartGuestA.id, apartGuestB.id],
    },
  ];

  // Together rules: pairs and one trio of relatives from different households.
  const ruleSeeds = [2, 2, 3];
  for (const count of ruleSeeds) {
    const guestIds = [];
    let guard = 0;
    while (guestIds.length < count && guard < 500) {
      guard += 1;
      const householdGuests = pick(random, multiMemberHouseholds);
      const candidate = pick(random, householdGuests);
      if (reserved.has(candidate.id)) continue;
      const alreadySameHousehold = [...reserved, ...guestIds].some(
        (id) => guests.find((guest) => guest.id === id)?.householdId === candidate.householdId,
      );
      if (alreadySameHousehold) continue;
      reserved.add(candidate.id);
      guestIds.push(candidate.id);
    }
    if (guestIds.length >= 2) {
      rules.push({ id: nextRuleId(), eventId, type: 'together', guestIds });
    }
  }

  const accessibleIndexes = new Set([0, 3, 6, 9, 12, 15, 16, 19, 22, 25, 26, 30, 34, 35]);
  const tables = Array.from({ length: TABLE_COUNT }, (_, index) => {
    let zone = 'warm';
    if (index >= 26) zone = 'draughty';
    else if (index >= 16) zone = 'neutral';
    return {
      id: nextTableId(),
      eventId,
      name: `Table ${index + 1}`,
      capacity: TABLE_CAPACITY,
      zone,
      accessible: accessibleIndexes.has(index),
      position: { x: (index % 8) * 140, y: Math.floor(index / 8) * 140 },
    };
  });

  return {
    event: { id: eventId, name: EVENT_NAME, date: EVENT_DATE },
    tables,
    households,
    guests,
    rules,
  };
}

async function seedDatabase() {
  const data = buildEventData();
  // PostgreSQL's now() is constant inside a transaction, so rows inserted in
  // one batch would share created_at and fall back to random UUID order. Give
  // each row an explicit increasing created_at so list and solver order match
  // the generated (deterministic) order on every machine.
  let tick = 0;
  const nextCreatedAt = () => new Date(Date.UTC(2026, 11, 1) + tick++);
  const stamp = new Date(Date.UTC(2026, 11, 1));

  await withTransaction(async (client) => {
    const existing = await client.query('select id from public.events where name = $1', [EVENT_NAME]);
    for (const row of existing.rows) {
      await client.query('delete from public.events where id = $1', [row.id]);
    }

    await client.query('insert into public.events (id, name, date, created_at, updated_at) values ($1, $2, $3, $4, $4)', [
      data.event.id,
      data.event.name,
      data.event.date,
      stamp,
    ]);

    for (let start = 0; start < data.tables.length; start += 100) {
      const chunk = data.tables.slice(start, start + 100);
      const values = [];
      const params = [];
      chunk.forEach((table, index) => {
        const base = index * 9;
        values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9})`);
        params.push(
          table.id, table.eventId, table.name, table.capacity, table.zone, table.accessible,
          table.position.x, table.position.y, nextCreatedAt(),
        );
      });
      await client.query(
        `insert into public.tables (id, event_id, name, capacity, zone, accessible, position_x, position_y, created_at)
         values ${values.join(', ')}`,
        params,
      );
    }

    for (let start = 0; start < data.households.length; start += 100) {
      const chunk = data.households.slice(start, start + 100);
      const values = [];
      const params = [];
      chunk.forEach((household, index) => {
        const base = index * 6;
        values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`);
        params.push(household.id, household.eventId, household.name, household.rsvpStatus, household.rsvpAt, nextCreatedAt());
      });
      await client.query(
        `insert into public.households (id, event_id, name, rsvp_status, rsvp_at, created_at)
         values ${values.join(', ')}`,
        params,
      );
    }

    for (let start = 0; start < data.guests.length; start += 100) {
      const chunk = data.guests.slice(start, start + 100);
      const values = [];
      const params = [];
      chunk.forEach((guest, index) => {
        const base = index * 9;
        values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9})`);
        params.push(
          guest.id, guest.eventId, guest.householdId, guest.name, guest.ageGroup,
          guest.needs, guest.seatUnits, guest.tableId, nextCreatedAt(),
        );
      });
      await client.query(
        `insert into public.guests (id, event_id, household_id, name, age_group, needs, seat_units, table_id, created_at)
         values ${values.join(', ')}`,
        params,
      );
    }

    for (const rule of data.rules) {
      await client.query(
        'insert into public.rules (id, event_id, type, guest_ids, created_at) values ($1, $2, $3, $4::uuid[], $5)',
        [rule.id, rule.eventId, rule.type, rule.guestIds, nextCreatedAt()],
      );
    }
  });

  const plan = await runSolve(data.event.id, { seed: 1 });

  return {
    eventId: data.event.id,
    eventName: data.event.name,
    tables: data.tables.length,
    households: data.households.length,
    guests: data.guests.length,
    rules: data.rules.length,
    pendingHouseholds: data.households.filter((household) => household.rsvpStatus === 'pending').length,
    score: plan.score,
    violations: plan.violations.length,
    stats: plan.stats,
  };
}

async function main() {
  try {
    const summary = await seedDatabase();
    console.log('Seed complete.');
    console.log(`Event: ${summary.eventName} (${summary.eventId})`);
    console.log(
      `Data: ${summary.guests} guests, ${summary.households} households, ${summary.tables} tables, ${summary.rules} rules, ${summary.pendingHouseholds} pending RSVPs.`,
    );
    console.log(
      `Plan: score ${summary.score}, ${summary.violations} remaining soft violations, ${summary.stats.seatedGuests}/${summary.stats.activeGuests} active guests seated.`,
    );
    console.log('Open the app and choose the event from the list, or go straight to its board.');
    console.log(`  http://localhost:3000/events/${summary.eventId}/board`);
  } catch (error) {
    console.error('Seed failed:', error.message);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}

const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === (await import('node:path')).resolve(process.argv[1]);
if (isDirectRun) {
  main();
}

export { seedDatabase, EVENT_NAME };

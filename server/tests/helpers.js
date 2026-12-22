let counter = 0;

function nextId(prefix = 'id') {
  counter += 1;
  return `${prefix}-${counter}`;
}

function table(id, overrides = {}) {
  return {
    id,
    name: id,
    capacity: 8,
    zone: 'neutral',
    accessible: false,
    ...overrides,
  };
}

function household(id, overrides = {}) {
  return {
    id,
    name: id,
    rsvpStatus: 'confirmed',
    ...overrides,
  };
}

function guest(id, householdId, overrides = {}) {
  return {
    id,
    householdId,
    name: id,
    ageGroup: 'adult',
    needs: [],
    tableId: null,
    locked: false,
    ...overrides,
  };
}

function problem(overrides = {}) {
  return {
    tables: [],
    households: [],
    guests: [],
    rules: [],
    ...overrides,
  };
}

module.exports = { nextId, table, household, guest, problem };

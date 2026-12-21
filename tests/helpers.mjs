let counter = 0;

export function nextId(prefix = 'id') {
  counter += 1;
  return `${prefix}-${counter}`;
}

export function table(id, overrides = {}) {
  return {
    id,
    name: id,
    capacity: 8,
    zone: 'neutral',
    accessible: false,
    ...overrides,
  };
}

export function household(id, overrides = {}) {
  return {
    id,
    name: id,
    rsvpStatus: 'confirmed',
    ...overrides,
  };
}

export function guest(id, householdId, overrides = {}) {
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

export function problem(overrides = {}) {
  return {
    tables: [],
    households: [],
    guests: [],
    rules: [],
    ...overrides,
  };
}

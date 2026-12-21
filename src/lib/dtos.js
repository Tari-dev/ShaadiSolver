function iso(value) {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : value;
}

export function eventDto(row) {
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    date: iso(row.date),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function tableDto(row) {
  return {
    _id: row.id,
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    capacity: row.capacity,
    zone: row.zone,
    accessible: row.accessible,
    position: { x: row.position_x, y: row.position_y },
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function householdDto(row) {
  return {
    _id: row.id,
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    rsvpStatus: row.rsvp_status,
    rsvpAt: iso(row.rsvp_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function guestDto(row) {
  return {
    _id: row.id,
    id: row.id,
    eventId: row.event_id,
    householdId: row.household_id,
    name: row.name,
    ageGroup: row.age_group,
    needs: row.needs ?? [],
    seatUnits: row.seat_units,
    tableId: row.table_id ?? null,
    locked: row.locked,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function ruleDto(row) {
  return {
    _id: row.id,
    id: row.id,
    eventId: row.event_id,
    type: row.type,
    guestIds: row.guest_ids ?? [],
    createdAt: iso(row.created_at),
  };
}

export function planDto(row) {
  return {
    _id: row.id,
    id: row.id,
    eventId: row.event_id,
    assignments: row.assignments ?? [],
    score: row.score,
    violations: row.violations ?? [],
    trigger: row.trigger_type,
    seed: row.seed,
    createdAt: iso(row.created_at),
  };
}

export const UNSEATED_ID = '__unseated__';

export function guestsById(plan) {
  return new Map((plan?.guests || []).map((guest) => [guest._id, guest]));
}

export function tablesById(plan) {
  return new Map((plan?.tables || []).map((table) => [table._id, table]));
}

/**
 * Returns a new plan object with one guest moved to `targetTableId` (or null).
 * Used to update the board optimistically before PATCH /seat confirms it.
 */
export function applyOptimisticMove(plan, guestId, targetTableId) {
  if (!plan) return plan;
  const nextTableId = targetTableId === UNSEATED_ID ? null : targetTableId || null;
  const movedGuest = plan.guests.find((guest) => guest._id === guestId);
  if (!movedGuest) return plan;

  const guests = plan.guests.map((guest) =>
    guest._id === guestId ? { ...guest, tableId: nextTableId } : guest,
  );
  const guestLookup = new Map(guests.map((guest) => [guest._id, guest]));

  const tables = plan.tables.map((table) => {
    const guestIds = guests
      .filter((guest) => guest.active && guest.tableId === table._id)
      .map((guest) => guest._id);
    const tableGuests = guestIds.map((id) => guestLookup.get(id));
    return {
      ...table,
      guestIds,
      guests: tableGuests,
      seatUnitsUsed: tableGuests.reduce((total, guest) => total + guest.seatUnits, 0),
    };
  });

  const activeGuests = guests.filter((guest) => guest.active);
  const seated = activeGuests.filter((guest) => guest.tableId);
  return {
    ...plan,
    guests,
    tables,
    stats: {
      ...plan.stats,
      seatedGuests: seated.length,
      unseatedGuests: activeGuests.length - seated.length,
      seatedSeatUnits: seated.reduce((total, guest) => total + guest.seatUnits, 0),
    },
  };
}

export function violationByTable(plan) {
  const map = new Map();
  for (const violation of plan?.violations || []) {
    for (const tableId of violation.tableIds || []) {
      if (!map.has(tableId)) map.set(tableId, []);
      map.get(tableId).push(violation);
    }
  }
  return map;
}

export function violationsByGuest(plan) {
  const map = new Map();
  for (const violation of plan?.violations || []) {
    for (const guestId of violation.guestIds || []) {
      if (!map.has(guestId)) map.set(guestId, []);
      map.get(guestId).push(violation);
    }
  }
  return map;
}

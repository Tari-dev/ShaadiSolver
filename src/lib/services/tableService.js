import { query, withTransaction } from '../db.js';
import { tableDto } from '../dtos.js';
import { ApiError } from '../errors.js';
import { requireEvent } from './eventService.js';

export async function listTables(eventId) {
  await requireEvent(eventId);
  const { rows } = await query(
    'select * from public.tables where event_id = $1 order by created_at asc, id asc',
    [eventId],
  );
  return rows.map(tableDto);
}

export async function createTable(eventId, data) {
  await requireEvent(eventId);
  const position = data.position || { x: 0, y: 0 };
  const { rows } = await query(
    `insert into public.tables (event_id, name, capacity, zone, accessible, position_x, position_y)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning *`,
    [eventId, data.name, data.capacity, data.zone, data.accessible, position.x, position.y],
  );
  return tableDto(rows[0]);
}

export async function updateTable(tableId, data) {
  const { rows } = await query('select * from public.tables where id = $1', [tableId]);
  const row = rows[0];
  if (!row) throw new ApiError(404, 'TABLE_NOT_FOUND', 'Table not found.');

  const seated = await query(
    'select id, name, needs, seat_units from public.guests where event_id = $1 and table_id = $2',
    [row.event_id, row.id],
  );
  const occupancy = seated.rows.reduce((total, guest) => total + (guest.seat_units || 1), 0);

  const nextCapacity = data.capacity ?? row.capacity;
  if (nextCapacity < occupancy) {
    throw new ApiError(
      422,
      'CAPACITY_BELOW_OCCUPANCY',
      `${row.name} currently holds ${occupancy} seat units. Move guests before reducing its capacity to ${nextCapacity}.`,
      { occupancy, requestedCapacity: nextCapacity },
    );
  }

  const nextAccessible = data.accessible ?? row.accessible;
  if (!nextAccessible) {
    const wheelchairGuests = seated.rows.filter((guest) => (guest.needs || []).includes('wheelchair'));
    if (wheelchairGuests.length > 0) {
      throw new ApiError(
        422,
        'ACCESSIBLE_TABLE_REQUIRED',
        `${row.name} seats ${wheelchairGuests.map((guest) => guest.name).join(', ')}, who ${wheelchairGuests.length === 1 ? 'uses' : 'use'} a wheelchair. Move them before marking this table inaccessible.`,
        { guestIds: wheelchairGuests.map((guest) => String(guest.id)) },
      );
    }
  }

  const nextName = data.name ?? row.name;
  const nextZone = data.zone ?? row.zone;
  const nextPosition = data.position ?? { x: row.position_x, y: row.position_y };

  const updated = await query(
    `update public.tables
     set name = $2, capacity = $3, zone = $4, accessible = $5,
         position_x = $6, position_y = $7, updated_at = now()
     where id = $1
     returning *`,
    [tableId, nextName, nextCapacity, nextZone, nextAccessible, nextPosition.x, nextPosition.y],
  );
  return tableDto(updated.rows[0]);
}

export async function deleteTable(tableId) {
  return withTransaction(async (client) => {
    const found = await client.query('select * from public.tables where id = $1', [tableId]);
    const table = found.rows[0];
    if (!table) throw new ApiError(404, 'TABLE_NOT_FOUND', 'Table not found.');

    const seated = await client.query(
      'select id from public.guests where event_id = $1 and table_id = $2',
      [table.event_id, table.id],
    );
    if (seated.rows.length > 0) {
      await client.query(
        'update public.guests set table_id = null, locked = false, updated_at = now() where event_id = $1 and table_id = $2',
        [table.event_id, table.id],
      );
    }
    await client.query('delete from public.tables where id = $1', [table.id]);
    return {
      deletedId: String(table.id),
      unseatedGuestIds: seated.rows.map((guest) => String(guest.id)),
    };
  });
}

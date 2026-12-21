import { query } from '../db.js';
import { eventDto } from '../dtos.js';
import { ApiError } from '../errors.js';

export async function requireEvent(eventId) {
  const { rows } = await query('select * from public.events where id = $1', [eventId]);
  if (!rows[0]) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  return eventDto(rows[0]);
}

export async function createEvent(data) {
  const { rows } = await query(
    'insert into public.events (name, date) values ($1, $2) returning *',
    [data.name, data.date],
  );
  return eventDto(rows[0]);
}

export async function listEvents() {
  const { rows } = await query('select * from public.events order by date asc, id asc');
  return rows.map(eventDto);
}

export async function getEvent(eventId) {
  return requireEvent(eventId);
}

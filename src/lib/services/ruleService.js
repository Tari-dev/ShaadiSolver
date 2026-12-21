import { query } from '../db.js';
import { ruleDto } from '../dtos.js';
import { ApiError } from '../errors.js';
import { requireEvent } from './eventService.js';

export async function listRules(eventId) {
  await requireEvent(eventId);
  const { rows } = await query(
    'select * from public.rules where event_id = $1 order by created_at asc, id asc',
    [eventId],
  );
  return rows.map(ruleDto);
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((value) => set.has(value));
}

export async function createRule(eventId, data) {
  await requireEvent(eventId);

  const existingGuests = await query(
    'select id, name from public.guests where event_id = $1 and id = any($2::uuid[])',
    [eventId, data.guestIds],
  );
  const foundIds = new Set(existingGuests.rows.map((guest) => String(guest.id)));
  const missingGuestIds = data.guestIds.filter((id) => !foundIds.has(id));
  if (missingGuestIds.length > 0) {
    throw new ApiError(400, 'INVALID_RULE_GUESTS', 'Every guest in a rule must belong to this event.', {
      missingGuestIds,
    });
  }

  const nameById = new Map(existingGuests.rows.map((guest) => [String(guest.id), guest.name]));
  const existingRules = (await query('select * from public.rules where event_id = $1', [eventId])).rows;

  for (const row of existingRules) {
    const existingIds = (row.guest_ids || []).map(String);
    const overlap = data.guestIds.filter((id) => existingIds.includes(id));

    if (row.type === data.type && sameSet(existingIds, data.guestIds)) {
      throw new ApiError(409, 'DUPLICATE_RULE', 'An identical rule already exists for this event.', {
        ruleId: String(row.id),
      });
    }

    if (row.type !== data.type && overlap.length >= 2) {
      const pair = overlap.slice(0, 2);
      throw new ApiError(
        409,
        'RULE_CONFLICT',
        `This ${data.type} rule conflicts with an existing ${row.type} rule for ${pair.map((id) => nameById.get(id) || id).join(' and ')}.`,
        { conflictRuleId: String(row.id), guestIds: pair },
      );
    }
  }

  const { rows } = await query(
    'insert into public.rules (event_id, type, guest_ids) values ($1, $2, $3::uuid[]) returning *',
    [eventId, data.type, data.guestIds],
  );
  return ruleDto(rows[0]);
}

export async function deleteRule(eventId, ruleId) {
  const { rows } = await query(
    'delete from public.rules where id = $1 and event_id = $2 returning *',
    [ruleId, eventId],
  );
  if (!rows[0]) throw new ApiError(404, 'RULE_NOT_FOUND', 'Rule not found for this event.');
  return { deletedId: String(rows[0].id) };
}

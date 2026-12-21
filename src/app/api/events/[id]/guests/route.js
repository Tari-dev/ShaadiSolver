import { getParams, json, parse, readJson, route } from '../../../../../lib/http.js';
import { createGuestSchema, idParams } from '../../../../../lib/validation.js';
import { createGuest, listGuests } from '../../../../../lib/services/guestService.js';

export const dynamic = 'force-dynamic';

export const GET = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  return json(await listGuests(id));
});

export const POST = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(createGuestSchema, await readJson(request));
  return json(await createGuest(id, body), 201);
});

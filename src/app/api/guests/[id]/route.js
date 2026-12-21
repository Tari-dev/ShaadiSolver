import { getParams, json, parse, readJson, route } from '../../../../lib/http.js';
import { idParams, updateGuestSchema } from '../../../../lib/validation.js';
import { deleteGuest, updateGuest } from '../../../../lib/services/guestService.js';

export const dynamic = 'force-dynamic';

export const PATCH = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(updateGuestSchema, await readJson(request));
  return json(await updateGuest(id, body));
});

export const DELETE = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  return json(await deleteGuest(id));
});

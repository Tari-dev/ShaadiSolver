import { getParams, json, parse, readJson, route } from '../../../../../lib/http.js';
import { idParams, seatGuestSchema } from '../../../../../lib/validation.js';
import { seatGuest } from '../../../../../lib/services/guestService.js';

export const dynamic = 'force-dynamic';

export const PATCH = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(seatGuestSchema, await readJson(request));
  return json(await seatGuest(id, body));
});

import { getParams, json, parse, readJson, route } from '../../../../../lib/http.js';
import { idParams, rsvpSchema } from '../../../../../lib/validation.js';
import { recordLateRsvp } from '../../../../../lib/services/planService.js';

export const dynamic = 'force-dynamic';

export const POST = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(rsvpSchema, await readJson(request));
  return json(await recordLateRsvp(id, body));
});

import { json, parse, readJson, route } from '../../../lib/http.js';
import { createEventSchema } from '../../../lib/validation.js';
import { createEvent, listEvents } from '../../../lib/services/eventService.js';

export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  return json({ events: await listEvents() });
});

export const POST = route(async (request) => {
  const body = parse(createEventSchema, await readJson(request));
  return json(await createEvent(body), 201);
});

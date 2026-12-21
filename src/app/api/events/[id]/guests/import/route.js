import { getParams, json, parse, route, readJson } from '../../../../../../lib/http.js';
import { idParams, importBodySchema } from '../../../../../../lib/validation.js';
import { importGuests } from '../../../../../../lib/services/importService.js';

export const dynamic = 'force-dynamic';

export const POST = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const contentType = String(request.headers.get('content-type') || '').toLowerCase();
  let csv;
  if (contentType.includes('text/csv') || contentType.includes('text/plain')) {
    csv = await request.text();
  } else {
    const body = parse(importBodySchema, await readJson(request));
    csv = body.csv;
  }
  return json(await importGuests(id, csv));
});

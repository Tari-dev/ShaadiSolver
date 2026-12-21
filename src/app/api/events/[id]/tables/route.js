import { getParams, json, parse, readJson, route } from '../../../../../lib/http.js';
import { createTableSchema, idParams } from '../../../../../lib/validation.js';
import { createTable, listTables } from '../../../../../lib/services/tableService.js';

export const dynamic = 'force-dynamic';

export const GET = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  return json({ tables: await listTables(id) });
});

export const POST = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(createTableSchema, await readJson(request));
  return json(await createTable(id, body), 201);
});

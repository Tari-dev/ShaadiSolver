import { getParams, json, parse, readJson, route } from '../../../../lib/http.js';
import { idParams, updateTableSchema } from '../../../../lib/validation.js';
import { deleteTable, updateTable } from '../../../../lib/services/tableService.js';

export const dynamic = 'force-dynamic';

export const PATCH = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(updateTableSchema, await readJson(request));
  return json(await updateTable(id, body));
});

export const DELETE = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  return json(await deleteTable(id));
});

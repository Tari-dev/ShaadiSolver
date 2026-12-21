import { getParams, json, parse, readJson, route } from '../../../../../lib/http.js';
import { idParams, solveSchema } from '../../../../../lib/validation.js';
import { runSolve } from '../../../../../lib/services/planService.js';

export const dynamic = 'force-dynamic';

export const POST = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(solveSchema, await readJson(request));
  return json(await runSolve(id, body));
});

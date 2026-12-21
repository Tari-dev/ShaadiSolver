import { getParams, json, parse, route } from '../../../../../lib/http.js';
import { idParams } from '../../../../../lib/validation.js';
import { getCurrentPlan } from '../../../../../lib/services/planService.js';

export const dynamic = 'force-dynamic';

export const GET = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  return json(await getCurrentPlan(id));
});

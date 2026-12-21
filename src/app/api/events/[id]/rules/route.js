import { getParams, json, parse, readJson, route } from '../../../../../lib/http.js';
import { createRuleSchema, idParams } from '../../../../../lib/validation.js';
import { createRule, listRules } from '../../../../../lib/services/ruleService.js';

export const dynamic = 'force-dynamic';

export const GET = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  return json({ rules: await listRules(id) });
});

export const POST = route(async (request, context) => {
  const { id } = parse(idParams, await getParams(context), 'params');
  const body = parse(createRuleSchema, await readJson(request));
  return json(await createRule(id, body), 201);
});

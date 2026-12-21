import { getParams, json, parse, route } from '../../../../../../lib/http.js';
import { eventRuleParams } from '../../../../../../lib/validation.js';
import { deleteRule } from '../../../../../../lib/services/ruleService.js';

export const dynamic = 'force-dynamic';

export const DELETE = route(async (request, context) => {
  const { id, ruleId } = parse(eventRuleParams, await getParams(context), 'params');
  return json(await deleteRule(id, ruleId));
});

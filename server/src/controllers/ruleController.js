const asyncHandler = require('../utils/asyncHandler');
const ruleService = require('../services/ruleService');

const listRules = asyncHandler(async (req, res) => {
  res.json({ rules: await ruleService.listRules(req.validated.params.id) });
});

const createRule = asyncHandler(async (req, res) => {
  const rule = await ruleService.createRule(req.validated.params.id, req.validated.body);
  res.status(201).json(rule);
});

const deleteRule = asyncHandler(async (req, res) => {
  res.json(await ruleService.deleteRule(req.validated.params.id, req.validated.params.ruleId));
});

module.exports = { listRules, createRule, deleteRule };

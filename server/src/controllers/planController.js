const asyncHandler = require('../utils/asyncHandler');
const planService = require('../services/planService');

const getPlan = asyncHandler(async (req, res) => {
  res.json(await planService.getCurrentPlan(req.validated.params.id));
});

const solveEvent = asyncHandler(async (req, res) => {
  const plan = await planService.runSolve(req.validated.params.id, req.validated.body);
  res.json(plan);
});

const recordRsvp = asyncHandler(async (req, res) => {
  const result = await planService.recordLateRsvp(req.validated.params.id, req.validated.body);
  res.json(result);
});

module.exports = { getPlan, solveEvent, recordRsvp };

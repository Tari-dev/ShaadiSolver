const express = require('express');
const validate = require('../middleware/validate');
const { idParams, eventRuleParams, createRuleSchema } = require('../validation/schemas');
const ruleController = require('../controllers/ruleController');

const router = express.Router();

router.get('/events/:id/rules', validate({ params: idParams }), ruleController.listRules);
router.post(
  '/events/:id/rules',
  validate({ params: idParams, body: createRuleSchema }),
  ruleController.createRule,
);
router.delete('/events/:id/rules/:ruleId', validate({ params: eventRuleParams }), ruleController.deleteRule);

module.exports = router;

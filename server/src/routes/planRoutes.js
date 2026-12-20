const express = require('express');
const validate = require('../middleware/validate');
const { idParams, solveSchema, rsvpSchema } = require('../validation/schemas');
const planController = require('../controllers/planController');

const router = express.Router();

router.get('/events/:id/plan', validate({ params: idParams }), planController.getPlan);
router.post('/events/:id/solve', validate({ params: idParams, body: solveSchema }), planController.solveEvent);
router.post('/events/:id/rsvp', validate({ params: idParams, body: rsvpSchema }), planController.recordRsvp);

module.exports = router;

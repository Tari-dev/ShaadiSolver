const express = require('express');
const validate = require('../middleware/validate');
const {
  idParams,
  createEventSchema,
  createTableSchema,
  createGuestSchema,
} = require('../validation/schemas');
const eventController = require('../controllers/eventController');
const tableController = require('../controllers/tableController');
const guestController = require('../controllers/guestController');

const router = express.Router();

router.post('/events', validate({ body: createEventSchema }), eventController.createEvent);
router.get('/events', eventController.listEvents);
router.get('/events/:id', validate({ params: idParams }), eventController.getEvent);

router.get('/events/:id/tables', validate({ params: idParams }), tableController.listTables);
router.post(
  '/events/:id/tables',
  validate({ params: idParams, body: createTableSchema }),
  tableController.createTable,
);

router.get('/events/:id/guests', validate({ params: idParams }), guestController.listGuests);
router.post(
  '/events/:id/guests',
  validate({ params: idParams, body: createGuestSchema }),
  guestController.createGuest,
);

module.exports = router;

const express = require('express');
const validate = require('../middleware/validate');
const {
  idParams,
  updateGuestSchema,
  seatGuestSchema,
} = require('../validation/schemas');
const guestController = require('../controllers/guestController');

const router = express.Router();

router.post(
  '/events/:id/guests/import',
  express.text({ type: ['text/csv', 'text/plain'], limit: '2mb' }),
  validate({ params: idParams }),
  guestController.importGuests,
);
router.patch('/guests/:id/seat', validate({ params: idParams, body: seatGuestSchema }), guestController.seatGuest);
router.patch('/guests/:id', validate({ params: idParams, body: updateGuestSchema }), guestController.updateGuest);
router.delete('/guests/:id', validate({ params: idParams }), guestController.deleteGuest);

module.exports = router;

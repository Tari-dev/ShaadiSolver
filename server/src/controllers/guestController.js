const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const guestService = require('../services/guestService');
const importService = require('../services/importService');
const { importBodySchema } = require('../validation/schemas');

const listGuests = asyncHandler(async (req, res) => {
  res.json(await guestService.listGuests(req.validated.params.id));
});

const createGuest = asyncHandler(async (req, res) => {
  const guest = await guestService.createGuest(req.validated.params.id, req.validated.body);
  res.status(201).json(guest);
});

const updateGuest = asyncHandler(async (req, res) => {
  res.json(await guestService.updateGuest(req.validated.params.id, req.validated.body));
});

const deleteGuest = asyncHandler(async (req, res) => {
  res.json(await guestService.deleteGuest(req.validated.params.id));
});

const seatGuest = asyncHandler(async (req, res) => {
  res.json(await guestService.seatGuest(req.validated.params.id, req.validated.body));
});

const importGuests = asyncHandler(async (req, res) => {
  let csv;
  if (typeof req.body === 'string') {
    csv = req.body;
  } else {
    const parsed = importBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'Invalid request data.',
        parsed.error.issues.map((issue) => ({
          path: issue.path.length ? issue.path.join('.') : 'body',
          message: issue.message,
          code: issue.code,
        })),
      );
    }
    csv = parsed.data.csv;
  }
  const report = await importService.importGuests(req.validated.params.id, csv);
  res.json(report);
});

module.exports = { listGuests, createGuest, updateGuest, deleteGuest, seatGuest, importGuests };

const asyncHandler = require('../utils/asyncHandler');
const eventService = require('../services/eventService');

const createEvent = asyncHandler(async (req, res) => {
  const event = await eventService.createEvent(req.validated.body);
  res.status(201).json(event);
});

const listEvents = asyncHandler(async (req, res) => {
  res.json({ events: await eventService.listEvents() });
});

const getEvent = asyncHandler(async (req, res) => {
  res.json(await eventService.getEvent(req.validated.params.id));
});

module.exports = { createEvent, listEvents, getEvent };

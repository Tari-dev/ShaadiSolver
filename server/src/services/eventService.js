const Event = require('../models/Event');
const ApiError = require('../utils/ApiError');

async function requireEvent(eventId) {
  const event = await Event.findById(eventId).lean();
  if (!event) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  return event;
}

async function createEvent(data) {
  const event = await Event.create({ name: data.name, date: data.date });
  return event.toJSON();
}

async function listEvents() {
  return Event.find().sort({ date: 1, _id: 1 }).lean();
}

async function getEvent(eventId) {
  return requireEvent(eventId);
}

module.exports = { requireEvent, createEvent, listEvents, getEvent };

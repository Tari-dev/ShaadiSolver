const Rule = require('../models/Rule');
const Guest = require('../models/Guest');
const ApiError = require('../utils/ApiError');
const { requireEvent } = require('./eventService');

async function listRules(eventId) {
  await requireEvent(eventId);
  return Rule.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean();
}

function sameSet(a, b) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((value) => set.has(value));
}

async function createRule(eventId, data) {
  await requireEvent(eventId);

  const existingGuests = await Guest.find({ eventId, _id: { $in: data.guestIds } })
    .select('_id name')
    .lean();
  const foundIds = new Set(existingGuests.map((guest) => String(guest._id)));
  const missingGuestIds = data.guestIds.filter((id) => !foundIds.has(id));
  if (missingGuestIds.length > 0) {
    throw new ApiError(400, 'INVALID_RULE_GUESTS', 'Every guest in a rule must belong to this event.', {
      missingGuestIds,
    });
  }

  const nameById = new Map(existingGuests.map((guest) => [String(guest._id), guest.name]));
  const existingRules = await Rule.find({ eventId }).lean();

  for (const rule of existingRules) {
    const existingIds = rule.guestIds.map(String);
    const overlap = data.guestIds.filter((id) => existingIds.includes(id));

    if (rule.type === data.type && sameSet(existingIds, data.guestIds)) {
      throw new ApiError(409, 'DUPLICATE_RULE', 'An identical rule already exists for this event.', {
        ruleId: String(rule._id),
      });
    }

    if (rule.type !== data.type && overlap.length >= 2) {
      const pair = overlap.slice(0, 2);
      throw new ApiError(
        409,
        'RULE_CONFLICT',
        `This ${data.type} rule conflicts with an existing ${rule.type} rule for ${pair.map((id) => nameById.get(id) || id).join(' and ')}.`,
        { conflictRuleId: String(rule._id), guestIds: pair },
      );
    }
  }

  const rule = await Rule.create({ eventId, type: data.type, guestIds: data.guestIds });
  return rule.toJSON();
}

async function deleteRule(eventId, ruleId) {
  const rule = await Rule.findOneAndDelete({ _id: ruleId, eventId });
  if (!rule) throw new ApiError(404, 'RULE_NOT_FOUND', 'Rule not found for this event.');
  return { deletedId: String(rule._id) };
}

module.exports = { listRules, createRule, deleteRule };

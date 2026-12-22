const Table = require('../models/Table');
const Guest = require('../models/Guest');
const ApiError = require('../utils/ApiError');
const { requireEvent } = require('./eventService');

async function listTables(eventId) {
  await requireEvent(eventId);
  return Table.find({ eventId }).sort({ createdAt: 1, _id: 1 }).lean();
}

async function createTable(eventId, data) {
  await requireEvent(eventId);
  const table = await Table.create({
    eventId,
    name: data.name,
    capacity: data.capacity,
    zone: data.zone,
    accessible: data.accessible,
    position: data.position || { x: 0, y: 0 },
  });
  return table.toJSON();
}

async function updateTable(tableId, data) {
  const table = await Table.findById(tableId);
  if (!table) throw new ApiError(404, 'TABLE_NOT_FOUND', 'Table not found.');

  const seated = await Guest.find({ eventId: table.eventId, tableId: table._id })
    .select('name needs seatUnits')
    .lean();
  const occupancy = seated.reduce((total, guest) => total + (guest.seatUnits || 1), 0);

  const nextCapacity = data.capacity ?? table.capacity;
  if (nextCapacity < occupancy) {
    throw new ApiError(
      422,
      'CAPACITY_BELOW_OCCUPANCY',
      `${table.name} currently holds ${occupancy} seat units. Move guests before reducing its capacity to ${nextCapacity}.`,
      { occupancy, requestedCapacity: nextCapacity },
    );
  }

  const nextAccessible = data.accessible ?? table.accessible;
  if (!nextAccessible) {
    const wheelchairGuests = seated.filter((guest) => (guest.needs || []).includes('wheelchair'));
    if (wheelchairGuests.length > 0) {
      throw new ApiError(
        422,
        'ACCESSIBLE_TABLE_REQUIRED',
        `${table.name} seats ${wheelchairGuests.map((guest) => guest.name).join(', ')}, who ${wheelchairGuests.length === 1 ? 'uses' : 'use'} a wheelchair. Move them before marking this table inaccessible.`,
        { guestIds: wheelchairGuests.map((guest) => String(guest._id)) },
      );
    }
  }

  if (data.name !== undefined) table.name = data.name;
  if (data.capacity !== undefined) table.capacity = data.capacity;
  if (data.zone !== undefined) table.zone = data.zone;
  if (data.accessible !== undefined) table.accessible = data.accessible;
  if (data.position !== undefined) table.position = data.position;

  await table.save();
  return table.toJSON();
}

async function deleteTable(tableId) {
  const table = await Table.findById(tableId);
  if (!table) throw new ApiError(404, 'TABLE_NOT_FOUND', 'Table not found.');

  const seated = await Guest.find({ eventId: table.eventId, tableId: table._id }).select('_id').lean();
  if (seated.length > 0) {
    await Guest.updateMany(
      { eventId: table.eventId, tableId: table._id },
      { $set: { tableId: null, locked: false } },
    );
  }
  await table.deleteOne();
  return {
    deletedId: String(table._id),
    unseatedGuestIds: seated.map((guest) => String(guest._id)),
  };
}

module.exports = { listTables, createTable, updateTable, deleteTable };

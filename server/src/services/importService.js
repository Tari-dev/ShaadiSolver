const { parse } = require('csv-parse/sync');
const { z } = require('zod');
const Household = require('../models/Household');
const Guest = require('../models/Guest');
const ApiError = require('../utils/ApiError');
const { requireEvent } = require('./eventService');
const { ageGroupEnum, needEnum, rsvpEnum } = require('../validation/schemas');

const REQUIRED_HEADERS = ['household', 'name', 'agegroup'];
const COLUMN_ORDER = ['household', 'name', 'ageGroup', 'needs', 'rsvpStatus'];

const rowSchema = z.object({
  household: z
    .string({ required_error: 'Household is required.' })
    .trim()
    .min(1, 'Household is required.')
    .max(120, 'Household must be 120 characters or fewer.'),
  name: z
    .string({ required_error: 'Guest name is required.' })
    .trim()
    .min(1, 'Guest name is required.')
    .max(120, 'Guest name must be 120 characters or fewer.'),
  ageGroup: ageGroupEnum,
  needs: z.array(needEnum),
  rsvpStatus: rsvpEnum.optional(),
});

function parseNeeds(raw) {
  if (raw === undefined || raw === null) return [];
  const parts = String(raw)
    .split(/[;|]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(parts)];
}

function trimCell(value) {
  return typeof value === 'string' ? value.trim() : value;
}

/**
 * Imports guests from CSV text. Columns (case-insensitive):
 * household,name,ageGroup,needs,rsvpStatus
 * Valid rows are imported; invalid rows are returned in `errors` with a row
 * number. `household` is matched case-insensitively to existing households.
 */
async function importGuests(eventId, csvText) {
  await requireEvent(eventId);

  if (typeof csvText !== 'string' || !csvText.trim()) {
    throw new ApiError(400, 'INVALID_CSV', 'Paste CSV text or choose a CSV file to import.');
  }

  let header = [];
  let parsedRecords;
  try {
    parsedRecords = parse(csvText, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
      info: true,
      columns(inputHeader) {
        header = inputHeader.map((column) => String(column).trim().toLowerCase());
        return header;
      },
    });
  } catch (error) {
    throw new ApiError(400, 'INVALID_CSV', `Could not read the CSV: ${error.message}`);
  }

  const missingHeaders = REQUIRED_HEADERS.filter((required) => !header.includes(required));
  if (missingHeaders.length > 0) {
    throw new ApiError(
      400,
      'INVALID_CSV',
      `CSV is missing required column${missingHeaders.length > 1 ? 's' : ''}: ${missingHeaders.join(', ')}. Required columns are household, name, ageGroup (needs and rsvpStatus are optional).`,
      { missingHeaders },
    );
  }

  if (!Array.isArray(parsedRecords) || parsedRecords.length === 0) {
    throw new ApiError(400, 'INVALID_CSV', 'The CSV has a header but no guest rows.');
  }

  const existingHouseholds = await Household.find({ eventId }).lean();
  const householdByKey = new Map(
    existingHouseholds.map((household) => [
      household.name.trim().toLowerCase(),
      { id: household._id, name: household.name, rsvpStatus: household.rsvpStatus },
    ]),
  );
  const newHouseholds = new Map();
  const accepted = [];
  const errors = [];

  for (const entry of parsedRecords) {
    const record = entry.record || entry;
    const line = entry.info?.lines ?? accepted.length + errors.length + 2;

    // csv-parse drops extra cells and pads missing ones when columns are
    // configured; the per-row error still carries the raw row so we can reject
    // it with an accurate count instead of importing a silently mangled guest.
    const rowError = entry.info?.error;
    if (rowError) {
      const rawRow = Array.isArray(rowError.record) ? rowError.record : [];
      const found = rawRow.length;
      const columnIndex = (name) => header.indexOf(name);
      const message =
        rowError.code === 'CSV_RECORD_INCONSISTENT_COLUMNS'
          ? `Too ${found > header.length ? 'many' : 'few'} columns: expected ${header.length}, found ${found}.`
          : `Could not read this row (${rowError.code}).`;
      errors.push({
        row: line,
        household: trimCell(rawRow[columnIndex('household')]) || undefined,
        name: trimCell(rawRow[columnIndex('name')]) || undefined,
        message,
      });
      continue;
    }

    if (record.__parsed_extra && record.__parsed_extra.length > 0) {
      errors.push({
        row: line,
        household: trimCell(record.household) || undefined,
        name: trimCell(record.name) || undefined,
        message: `Too many columns: expected at most ${header.length}, found ${header.length + record.__parsed_extra.length}.`,
      });
      continue;
    }

    const rawHousehold = trimCell(record.household);
    const rawName = trimCell(record.name);
    const rawStatus = trimCell(record.rsvpstatus);
    const candidate = {
      household: rawHousehold,
      name: rawName,
      ageGroup: trimCell(record.agegroup),
      needs: parseNeeds(record.needs),
      rsvpStatus: rawStatus === '' || rawStatus === undefined ? undefined : String(rawStatus).toLowerCase(),
    };

    const parsed = rowSchema.safeParse(candidate);
    if (!parsed.success) {
      errors.push({
        row: line,
        household: rawHousehold || undefined,
        name: rawName || undefined,
        message: parsed.error.issues.map((issue) => issue.message).join(' '),
      });
      continue;
    }

    const row = parsed.data;
    const key = row.household.trim().toLowerCase();
    let household = householdByKey.get(key);
    if (!household) {
      household = newHouseholds.get(key);
      if (!household) {
        household = {
          id: null,
          name: row.household,
          rsvpStatus: row.rsvpStatus || 'confirmed',
        };
        newHouseholds.set(key, household);
      } else if (row.rsvpStatus && row.rsvpStatus !== household.rsvpStatus) {
        errors.push({
          row: line,
          household: row.household,
          name: row.name,
          message: `RSVP status "${row.rsvpStatus}" conflicts with "${household.rsvpStatus}" set by an earlier row for the "${household.name}" household.`,
        });
        continue;
      }
    } else if (row.rsvpStatus && row.rsvpStatus !== household.rsvpStatus) {
      errors.push({
        row: line,
        household: row.household,
        name: row.name,
        message: `RSVP status "${row.rsvpStatus}" conflicts with the existing "${household.name}" household, which is "${household.rsvpStatus}".`,
      });
      continue;
    }

    accepted.push({ row, key, line });
  }

  // Only households that own at least one valid row are created.
  const usedKeys = new Set(accepted.map((item) => item.key));
  for (const [key, household] of newHouseholds) {
    if (!usedKeys.has(key)) continue;
    const created = await Household.create({
      eventId,
      name: household.name,
      rsvpStatus: household.rsvpStatus,
      rsvpAt: household.rsvpStatus === 'pending' ? null : new Date(),
    });
    household.id = created._id;
    householdByKey.set(key, household);
  }

  const guestDocs = accepted.map(({ row, key }) => {
    const needs = row.needs;
    return {
      eventId,
      householdId: householdByKey.get(key).id,
      name: row.name,
      ageGroup: row.ageGroup,
      needs,
      seatUnits: needs.includes('wheelchair') ? 2 : 1,
      tableId: null,
      locked: false,
    };
  });
  if (guestDocs.length > 0) await Guest.insertMany(guestDocs);

  return {
    imported: guestDocs.length,
    skipped: errors.length,
    householdsCreated: [...newHouseholds.values()].filter((household) => household.id).length,
    columns: COLUMN_ORDER,
    errors: errors.sort((a, b) => a.row - b.row),
  };
}

module.exports = { importGuests, parseNeeds };

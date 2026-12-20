const { z } = require('zod');

const objectId = z
  .string({ required_error: 'An id is required.', invalid_type_error: 'An id must be a string.' })
  .regex(/^[a-f\d]{24}$/i, 'Must be a valid 24-character id.');

const idParams = z.object({ id: objectId });
const eventRuleParams = z.object({ id: objectId, ruleId: objectId });

const eventDate = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() ? new Date(value) : value),
  z.date({
    required_error: 'Event date is required.',
    invalid_type_error: 'Enter a valid event date.',
  }),
);

const createEventSchema = z.object({
  name: z
    .string({ required_error: 'Event name is required.' })
    .trim()
    .min(1, 'Event name is required.')
    .max(120, 'Event name must be 120 characters or fewer.'),
  date: eventDate,
});

const zoneEnum = z.enum(['warm', 'neutral', 'draughty'], {
  errorMap: () => ({ message: 'Zone must be warm, neutral or draughty.' }),
});
const ageGroupEnum = z.enum(['child', 'adult', 'senior'], {
  errorMap: () => ({ message: 'Age group must be child, adult or senior.' }),
});
const needEnum = z.enum(['wheelchair', 'mobility'], {
  errorMap: () => ({ message: 'Needs can only be wheelchair or mobility.' }),
});
const rsvpEnum = z.enum(['pending', 'confirmed', 'declined'], {
  errorMap: () => ({ message: 'RSVP status must be pending, confirmed or declined.' }),
});

const tableBaseFields = {
  name: z
    .string({ required_error: 'Table name is required.' })
    .trim()
    .min(1, 'Table name is required.')
    .max(80, 'Table name must be 80 characters or fewer.'),
  capacity: z.coerce
    .number({ invalid_type_error: 'Capacity must be a number.' })
    .int('Capacity must be a whole number.')
    .min(1, 'Capacity must be at least 1.')
    .max(2000, 'Capacity must be 2000 or fewer.'),
  zone: zoneEnum,
  accessible: z.boolean({ invalid_type_error: 'Accessible must be true or false.' }),
  position: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
    })
    .optional(),
};

const createTableSchema = z.object({
  ...tableBaseFields,
  zone: zoneEnum.default('neutral'),
  accessible: z.boolean().default(false),
});

const updateTableSchema = z
  .object(tableBaseFields)
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

const guestBaseFields = {
  name: z
    .string({ required_error: 'Guest name is required.' })
    .trim()
    .min(1, 'Guest name is required.')
    .max(120, 'Guest name must be 120 characters or fewer.'),
  ageGroup: ageGroupEnum,
  needs: z.array(needEnum).max(2, 'Choose at most two needs.').default([]),
};

const createGuestSchema = z
  .object({
    ...guestBaseFields,
    householdId: objectId.optional(),
    householdName: z
      .string()
      .trim()
      .min(1, 'Household name is required.')
      .max(120, 'Household name must be 120 characters or fewer.')
      .optional(),
    rsvpStatus: rsvpEnum.optional(),
  })
  .superRefine((data, ctx) => {
    const hasId = Boolean(data.householdId);
    const hasName = Boolean(data.householdName);
    if (hasId === hasName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['householdId'],
        message: 'Choose an existing household or enter a new household name.',
      });
    }
  });

const updateGuestSchema = z
  .object({
    name: guestBaseFields.name.optional(),
    ageGroup: ageGroupEnum.optional(),
    needs: z.array(needEnum).max(2, 'Choose at most two needs.').optional(),
    locked: z.boolean({ invalid_type_error: 'Locked must be true or false.' }).optional(),
    householdId: objectId.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

const seatGuestSchema = z.object({
  tableId: objectId.nullable(),
});

const createRuleSchema = z
  .object({
    type: z.enum(['apart', 'together'], {
      errorMap: () => ({ message: 'Rule type must be apart or together.' }),
    }),
    guestIds: z
      .array(objectId, { required_error: 'Choose at least two guests.' })
      .min(2, 'Choose at least two guests.')
      .max(60, 'A rule can mention at most 60 guests.'),
  })
  .superRefine((data, ctx) => {
    if (new Set(data.guestIds).size !== data.guestIds.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['guestIds'],
        message: 'Each guest can appear only once in a rule.',
      });
    }
  });

const rsvpGuestSchema = z.object({
  name: guestBaseFields.name,
  ageGroup: ageGroupEnum,
  needs: z.array(needEnum).max(2, 'Choose at most two needs.').default([]),
});

const rsvpSchema = z.union([
  z.object({ householdId: objectId }),
  z.object({
    householdName: z
      .string({ required_error: 'Household name is required.' })
      .trim()
      .min(1, 'Household name is required.')
      .max(120, 'Household name must be 120 characters or fewer.'),
    guests: z
      .array(rsvpGuestSchema, { required_error: 'Add at least one guest.' })
      .min(1, 'Add at least one guest.')
      .max(50, 'Add at most 50 guests in one RSVP.'),
  }),
]);

const solveSchema = z
  .object({
    seed: z.coerce
      .number({ invalid_type_error: 'Seed must be a number.' })
      .int('Seed must be a whole number.')
      .min(0, 'Seed cannot be negative.')
      .max(2147483647, 'Seed is too large.')
      .optional(),
  })
  .default({});

const importBodySchema = z.object({
  csv: z.string({ required_error: 'CSV text is required.' }).min(1, 'CSV text is required.'),
});

module.exports = {
  objectId,
  idParams,
  eventRuleParams,
  createEventSchema,
  createTableSchema,
  updateTableSchema,
  createGuestSchema,
  updateGuestSchema,
  seatGuestSchema,
  createRuleSchema,
  rsvpSchema,
  solveSchema,
  importBodySchema,
  ageGroupEnum,
  needEnum,
  rsvpEnum,
};

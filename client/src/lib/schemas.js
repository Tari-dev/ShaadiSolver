import { z } from 'zod';

// These schemas intentionally mirror server/src/validation/schemas.js so the
// same validation messages appear in the browser before a request is sent.

export const objectId = z
  .string()
  .regex(/^[a-f\d]{24}$/i, 'Must be a valid 24-character id.');

export const zoneEnum = z.enum(['warm', 'neutral', 'draughty'], {
  errorMap: () => ({ message: 'Zone must be warm, neutral or draughty.' }),
});

export const ageGroupEnum = z.enum(['child', 'adult', 'senior'], {
  errorMap: () => ({ message: 'Age group must be child, adult or senior.' }),
});

export const needEnum = z.enum(['wheelchair', 'mobility'], {
  errorMap: () => ({ message: 'Needs can only be wheelchair or mobility.' }),
});

export const rsvpEnum = z.enum(['pending', 'confirmed', 'declined'], {
  errorMap: () => ({ message: 'RSVP status must be pending, confirmed or declined.' }),
});

export const eventSchema = z.object({
  name: z
    .string({ required_error: 'Event name is required.' })
    .trim()
    .min(1, 'Event name is required.')
    .max(120, 'Event name must be 120 characters or fewer.'),
  date: z
    .string({ required_error: 'Event date is required.' })
    .min(1, 'Event date is required.')
    .refine((value) => !Number.isNaN(new Date(value).getTime()), 'Enter a valid event date.'),
});

export const tableSchema = z.object({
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
  accessible: z.boolean().default(false),
});

// Checkbox groups can arrive as undefined, a single string or an array.
const checkboxArray = z.preprocess(
  (value) => (value == null ? [] : Array.isArray(value) ? value : [value]),
  z.array(needEnum).max(2, 'Choose at most two needs.'),
);

export const guestFormSchema = z
  .object({
    householdChoice: z
      .string({ required_error: 'Choose an existing household or enter a new household name.' })
      .min(1, 'Choose an existing household or enter a new household name.'),
    householdName: z
      .string()
      .trim()
      .max(120, 'Household name must be 120 characters or fewer.')
      .optional()
      .or(z.literal('')),
    name: z
      .string({ required_error: 'Guest name is required.' })
      .trim()
      .min(1, 'Guest name is required.')
      .max(120, 'Guest name must be 120 characters or fewer.'),
    ageGroup: ageGroupEnum,
    needs: checkboxArray,
    rsvpStatus: rsvpEnum.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.householdChoice === '__new__' && !data.householdName) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['householdName'],
        message: 'Household name is required.',
      });
    }
  });

const idArray = z.preprocess(
  (value) => (value == null ? [] : Array.isArray(value) ? value : [value]),
  z
    .array(objectId)
    .min(2, 'Choose at least two guests.')
    .max(60, 'A rule can mention at most 60 guests.'),
);

export const ruleFormSchema = z.object({
  type: z.enum(['apart', 'together'], {
    errorMap: () => ({ message: 'Rule type must be apart or together.' }),
  }),
  guestIds: idArray,
});

export const rsvpGuestSchema = z.object({
  name: z
    .string({ required_error: 'Guest name is required.' })
    .trim()
    .min(1, 'Guest name is required.')
    .max(120, 'Guest name must be 120 characters or fewer.'),
  ageGroup: ageGroupEnum,
  needs: checkboxArray,
});

export const rsvpNewSchema = z.object({
  householdName: z
    .string({ required_error: 'Household name is required.' })
    .trim()
    .min(1, 'Household name is required.')
    .max(120, 'Household name must be 120 characters or fewer.'),
  guests: z
    .array(rsvpGuestSchema)
    .min(1, 'Add at least one guest.')
    .max(50, 'Add at most 50 guests in one RSVP.'),
});

export const solveSchema = z.object({
  seed: z.coerce
    .number({ invalid_type_error: 'Seed must be a number.' })
    .int('Seed must be a whole number.')
    .min(0, 'Seed cannot be negative.')
    .max(2147483647, 'Seed is too large.'),
});

import { ZodError } from 'zod';

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
}

function errorBody(code, message, details = null) {
  return { error: { code, message, details } };
}

/**
 * Converts any thrown value into the app's single error shape:
 * { error: { code, message, details } } with an appropriate HTTP status.
 */
export function toErrorResponse(error) {
  if (error instanceof ApiError) {
    return { status: error.status, body: errorBody(error.code, error.message, error.details) };
  }

  if (error instanceof ZodError) {
    return {
      status: 400,
      body: errorBody(
        'VALIDATION_ERROR',
        'Invalid request data.',
        error.issues.map((issue) => ({
          path: issue.path.length ? issue.path.join('.') : 'body',
          message: issue.message,
          code: issue.code,
        })),
      ),
    };
  }

  // PostgreSQL unique_violation
  if (error && error.code === '23505') {
    const constraint = String(error.constraint || '');
    const named = constraint.includes('name') || constraint.includes('event_id_name');
    return {
      status: 409,
      body: errorBody(
        'DUPLICATE_KEY',
        named ? 'A record with that name already exists for this event.' : 'That record already exists.',
        { fields: named ? ['name', 'eventId'] : [] },
      ),
    };
  }

  // PostgreSQL invalid_text_representation (usually an invalid UUID)
  if (error && error.code === '22P02') {
    return {
      status: 400,
      body: errorBody('INVALID_ID', 'The supplied id is not valid.', null),
    };
  }

  // PostgreSQL check_violation
  if (error && error.code === '23514') {
    return {
      status: 400,
      body: errorBody('VALIDATION_ERROR', 'Invalid request data.', [
        { path: 'body', message: 'One or more values violate a database constraint.', code: '23514' },
      ]),
    };
  }

  // PostgreSQL foreign_key_violation
  if (error && error.code === '23503') {
    return {
      status: 409,
      body: errorBody('CONFLICT', 'That change conflicts with related data.', { constraint: error.constraint || null }),
    };
  }

  if (error instanceof SyntaxError && /JSON/i.test(error.message)) {
    return {
      status: 400,
      body: errorBody('MALFORMED_JSON', 'The request body contains invalid JSON.'),
    };
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error('[unhandled error]', error);
  }
  return {
    status: 500,
    body: errorBody('INTERNAL_ERROR', 'Something went wrong on the server.'),
  };
}

export function errorResponse(error) {
  const { status, body } = toErrorResponse(error);
  return Response.json(body, { status });
}

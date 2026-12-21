import { ApiError, errorResponse } from './errors.js';

export function json(data, status = 200) {
  return Response.json(data, { status });
}

export async function readJson(request) {
  const text = await request.text();
  if (!text || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, 'MALFORMED_JSON', 'The request body contains invalid JSON.');
  }
}

/**
 * Parses a value with a Zod schema and throws the standard validation ApiError
 * on failure. `source` labels paths when an issue has no path of its own.
 */
export function parse(schema, value, source = 'body') {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Invalid request data.',
      result.error.issues.map((issue) => ({
        path: issue.path.length ? issue.path.join('.') : source,
        message: issue.message,
        code: issue.code,
      })),
    );
  }
  return result.data;
}

export async function getParams(context) {
  return (await context?.params) ?? {};
}

/**
 * Wraps a Next.js route handler so any thrown error becomes the app's standard
 * JSON error response. Keeps every route thin: validate, call service, respond.
 */
export function route(handler) {
  return async function wrappedRoute(request, context) {
    try {
      return await handler(request, context);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

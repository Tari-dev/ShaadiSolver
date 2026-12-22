const { ZodError } = require('zod');
const ApiError = require('../utils/ApiError');

/**
 * Usage: validate({ params: idParams, body: createGuestSchema })
 * Parsed values are attached to req.validated so controllers never read raw
 * request data and coercion/defaults happen in one place.
 */
function validate(schemas = {}) {
  return function validateRequest(req, res, next) {
    try {
      const validated = {};
      for (const source of ['params', 'query', 'body']) {
        const schema = schemas[source];
        if (!schema) continue;
        const input = source === 'body' && req.body === undefined ? {} : req[source];
        const result = schema.safeParse(input);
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
        validated[source] = result.data;
      }
      req.validated = validated;
      next();
    } catch (error) {
      next(error);
    }
  };
}

module.exports = validate;
module.exports.ZodError = ZodError;

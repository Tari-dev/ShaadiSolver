const { ZodError } = require('zod');
const ApiError = require('../utils/ApiError');
const env = require('../config/env');

function sendError(res, status, code, message, details = null) {
  return res.status(status).json({ error: { code, message, details } });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof ApiError) {
    return sendError(res, error.status, error.code, error.message, error.details);
  }

  if (error instanceof ZodError) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      'Invalid request data.',
      error.issues.map((issue) => ({
        path: issue.path.length ? issue.path.join('.') : 'body',
        message: issue.message,
        code: issue.code,
      })),
    );
  }

  if (error && error.code === 11000) {
    const fields = Object.keys(error.keyPattern || error.keyValue || {});
    const named = fields.includes('name') && fields.includes('eventId');
    return sendError(
      res,
      409,
      'DUPLICATE_KEY',
      named ? 'A record with that name already exists for this event.' : 'That record already exists.',
      { fields },
    );
  }

  if (error && error.name === 'CastError') {
    return sendError(res, 400, 'INVALID_ID', 'The supplied id is not valid.', {
      path: error.path,
      value: error.value,
    });
  }

  if (error && error.name === 'ValidationError' && error.errors) {
    const details = Object.values(error.errors).map((item) => ({
      path: item.path,
      message: item.message,
    }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid request data.', details);
  }

  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return sendError(res, 400, 'MALFORMED_JSON', 'The request body contains invalid JSON.');
  }

  if (env.nodeEnv !== 'test') {
    console.error('[unhandled error]', error);
  }
  return sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong on the server.');
}

module.exports = errorHandler;

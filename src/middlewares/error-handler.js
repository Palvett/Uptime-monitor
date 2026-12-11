import { logger } from './logger.js';

// Custom error class
export class AppError extends Error {
  constructor(message, statusCode) {
    super(message);

    this.statusCode = statusCode;
    Error.captureStackTrace(this, this.constructor);
  }
}

const DB_DOWN_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', '57P01', '57P03']);

const isDatabaseUnavailable = (err) =>
  DB_DOWN_CODES.has(err.code) || /timeout exceeded when trying to connect|Connection terminated/i.test(err.message ?? '');

// Error handler middleware
export const errorHandler = (err, _req, res, _next) => {
  let statusCode = 500;
  let message = 'Internal Server Error';

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
  } else if (isDatabaseUnavailable(err)) {
    statusCode = 503;
    message = 'Database unavailable';
    logger.error(`Database unavailable: ${err.message}`);
  } else if (err.type === 'entity.parse.failed') {
    statusCode = 400;
    message = 'Invalid JSON in request body';
  } else {
    logger.error(`Unexpected Error: ${err.message}`);
    logger.error(err.stack);
  }

  res.status(statusCode).json({
    statusCode,
    message,
    ...(process.env.NODE_ENV === 'development' && {
      stack: err.stack,
    }),
  });
};

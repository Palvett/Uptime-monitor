import { ZodError } from 'zod';
import { AppError } from './error-handler.js';

export const validate = (schema) => async (req, _res, next) => {
  try {
    // Zod returns the cleaned data: numbers converted, defaults applied.
    // In Express 5 req.query is read-only, so we store the result separately.
    req.validated = await schema.parseAsync({
      body: req.body,
      query: req.query,
      params: req.params,
    });
    next();
  } catch (error) {
    if (error instanceof ZodError) {
      const errors = error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      return next(new AppError(`Validation Error: ${JSON.stringify(errors)}`, 400));
    }
    next(error);
  }
};

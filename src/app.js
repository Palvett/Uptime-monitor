import express from 'express';
import cors from 'cors';
import compression from 'compression';
import helmet from 'helmet';
import hpp from 'hpp';

import { ENV } from '#src/config/env.js';
import { morganMiddleware } from '#src/middlewares/logger.js';
import { AppError, errorHandler } from '#src/middlewares/error-handler.js';
import healthcheckRoutes from '#src/modules/healthcheck/healthcheck.route.js';
import monitorsRoutes from '#src/modules/monitors/monitors.route.js';
import checksRoutes from '#src/modules/checks/checks.route.js';
import incidentsRoutes from '#src/modules/incidents/incidents.route.js';
import statusRoutes from '#src/modules/status/status.route.js';
import docsRoutes from '#src/docs.js';

export const createApp = () => {
  const app = express();

  app.use(docsRoutes);

  app.use(helmet());
  app.use(hpp());

  app.use(
    cors({
      origin: ENV.CORS_ORIGIN,
      credentials: true,
    }),
  );

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(compression());

  app.use(morganMiddleware);

  app.use(healthcheckRoutes);
  app.use(monitorsRoutes);
  app.use(checksRoutes);
  app.use(incidentsRoutes);
  app.use(statusRoutes);

  // Send people who open the bare URL to the API docs.
  app.get('/', (_req, res) => res.redirect('/docs'));

  app.use((_req, _res, next) => {
    next(new AppError('Route not found', 404));
  });

  app.use(errorHandler);

  return app;
};

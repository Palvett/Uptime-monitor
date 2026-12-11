import { createApp } from './app.js';
import { ENV } from './config/env.js';
import { pool } from './config/db.js';
import { logger } from './middlewares/logger.js';
import { createScheduler } from './modules/checks/scheduler.js';

const startServer = () => {
  const app = createApp();
  const scheduler = createScheduler();

  const server = app.listen(ENV.PORT, () => {
    logger.info(`Server started on port ${ENV.PORT}`);
    logger.info(`Environment: ${ENV.NODE_ENV}`);
    scheduler.start();
  });

  // Graceful shutdown
  let shuttingDown = false;
  const gracefulShutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received. Starting graceful shutdown...`);

    server.close(async () => {
      await scheduler.stop();
      await pool.end();
      logger.info('Server closed');
      process.exit(0);
    });

    // Force shutdown after 10 seconds
    setTimeout(() => {
      logger.error('Forcing shutdown');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  // Handle unhandled promise rejections
  process.on('unhandledRejection', (reason) => {
    logger.error(`Unhandled Rejection: ${reason?.message ?? reason}`);
    logger.error(reason?.stack);
    gracefulShutdown('unhandledRejection');
  });

  // Handle uncaught exceptions
  process.on('uncaughtException', (error) => {
    logger.error(`Uncaught Exception: ${error.message}`);
    logger.error(error.stack);
    gracefulShutdown('uncaughtException');
  });
};

startServer();

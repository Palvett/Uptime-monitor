import pg from 'pg';
import { ENV } from './env.js';
import { logger } from '#src/middlewares/logger.js';

// Tests set NODE_ENV=test so they use the disposable test database.
const connectionString = ENV.NODE_ENV === 'test' ? ENV.TEST_DATABASE_URL : ENV.DATABASE_URL;

if (!connectionString) {
  throw new Error('No database URL configured (check DATABASE_URL / TEST_DATABASE_URL)');
}

export const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 5000 });

// An idle connection can drop (e.g. Postgres restarts). Log it instead of crashing.
pool.on('error', (err) => {
  logger.error(`Idle database client error: ${err.message}`);
});

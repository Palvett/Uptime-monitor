import pg from 'pg';
import { ENV } from './env.js';

// Tests set NODE_ENV=test so they use the disposable test database.
const connectionString = ENV.NODE_ENV === 'test' ? ENV.TEST_DATABASE_URL : ENV.DATABASE_URL;

if (!connectionString) {
  throw new Error('No database URL configured (check DATABASE_URL / TEST_DATABASE_URL)');
}

export const pool = new pg.Pool({ connectionString, max: 10 });

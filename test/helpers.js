import { readFileSync } from 'node:fs';
import http from 'node:http';
import { ENV } from '#src/config/env.js';
import { pool } from '#src/config/db.js';
import { createApp } from '#src/app.js';

// Safety guard: these helpers DROP tables, so they must only ever touch the TEST database.
const testUrl = ENV.TEST_DATABASE_URL;
if (ENV.NODE_ENV !== 'test' || !testUrl || !/test/i.test(new URL(testUrl).pathname)) {
  throw new Error(
    'Refusing to run: needs NODE_ENV=test and a TEST_DATABASE_URL whose database name contains "test"',
  );
}

export { pool };

const schemaSql = readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8');

// Rebuilds the schema from scratch.
export const resetDatabase = async () => {
  await pool.query('DROP TABLE IF EXISTS incidents, checks, monitors CASCADE');
  await pool.query(schemaSql);
};

// Empties every table and restarts the ids at 1.
export const clearData = () => pool.query('TRUNCATE monitors RESTART IDENTITY CASCADE');

// Starts the real Express app on a random free port.
export const startApp = async () => {
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
};

// Small fetch wrapper that returns { status, headers, body (parsed JSON or null), text }.
export const makeClient = (baseUrl) => async (method, path, body) => {
  const res = await fetch(baseUrl + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // not JSON (for example CSV)
  }
  return { status: res.status, headers: res.headers, body: json, text };
};

// A tiny local website whose behaviour the test controls:
// 'ok' answers 200, 'error' answers 500, 'hang' never answers at all.
export const createMockTarget = async (initial = 'ok') => {
  let behavior = initial;
  const server = http.createServer((_req, res) => {
    if (behavior === 'hang') return;
    res.statusCode = behavior === 'error' ? 500 : 200;
    res.end('mock');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    setBehavior: (next) => {
      behavior = next;
    },
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
};

export const insertMonitor = async (url, name = 'test monitor') => {
  const { rows } = await pool.query(
    'INSERT INTO monitors (name, url) VALUES ($1, $2) RETURNING *',
    [name, url],
  );
  return rows[0];
};

// Pretend time has passed: make every stored check an hour old, so monitors are due again.
export const ageChecks = () =>
  pool.query("UPDATE checks SET checked_at = checked_at - interval '1 hour'");

// Polls until condition() is true, or fails the test after timeoutMs.
export const waitFor = async (condition, { timeoutMs = 5000, everyMs = 50 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  throw new Error('waitFor: condition was not met in time');
};
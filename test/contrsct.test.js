import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearData, makeClient, pool, resetDatabase, startApp } from './helpers.js';

describe('API contract', () => {
  let app;
  let call;

  before(async () => {
    await resetDatabase();
    app = await startApp();
    call = makeClient(app.baseUrl);
  });

  beforeEach(clearData);

  after(async () => {
    await app.close();
    await pool.end(); // teardown closes the pool
  });

  const create = (overrides = {}) =>
    call('POST', '/monitors', { name: 'Example', url: 'https://example.com', ...overrides });

  test('GET /health reports the server and the database', async () => {
    const res = await call('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.database, 'up');
  });

  test('POST /monitors creates a monitor with defaults (201 + Location)', async () => {
    const res = await create();
    assert.equal(res.status, 201);
    assert.equal(res.body.interval_seconds, 60);
    assert.equal(res.body.expected_status, 200);
    assert.equal(res.body.is_active, true);
    assert.equal(res.headers.get('location'), `/monitors/${res.body.id}`);
  });

  test('POST /monitors rejects invalid input with 400', async () => {
    const bad = [
      { name: 'x' }, // url missing
      { name: 'x', url: 'ftp://example.com' }, // not http(s)
      { name: 'x', url: 'not a url' },
      { name: 'x', url: 'https://example.com', interval_seconds: 5 },
      { name: 'x', url: 'https://example.com', interval_seconds: 3601 },
      { name: 'x', url: 'https://example.com', expected_status: 99 },
      { name: '', url: 'https://example.com' },
      { name: 'x', url: 'https://example.com', id: 99 }, // unknown field
    ];
    for (const body of bad) {
      const res = await call('POST', '/monitors', body);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body)}`);
    }
  });

  test('malformed JSON is a 400, not a 500', async () => {
    const res = await fetch(`${app.baseUrl}/monitors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{oops',
    });
    assert.equal(res.status, 400);
  });

  test('registering the same URL twice is a 409', async () => {
    assert.equal((await create()).status, 201);
    assert.equal((await create({ name: 'Again' })).status, 409);
  });

  test('GET /monitors/:id is 200, 404 for a missing id, 400 for a bad id', async () => {
    const { body: made } = await create();
    assert.equal((await call('GET', `/monitors/${made.id}`)).status, 200);
    assert.equal((await call('GET', '/monitors/99999')).status, 404);
    assert.equal((await call('GET', '/monitors/abc')).status, 400);
    assert.equal((await call('GET', '/monitors/99999999999')).status, 400);
  });

  test('PATCH changes a monitor (204); empty body is 400; unknown id is 404', async () => {
    const { body: made } = await create();
    const patch = await call('PATCH', `/monitors/${made.id}`, {
      is_active: false,
      interval_seconds: 30,
    });
    assert.equal(patch.status, 204);

    const { body: updated } = await call('GET', `/monitors/${made.id}`);
    assert.equal(updated.is_active, false);
    assert.equal(updated.interval_seconds, 30);

    assert.equal((await call('PATCH', `/monitors/${made.id}`, {})).status, 400);
    assert.equal((await call('PATCH', '/monitors/99999', { is_active: true })).status, 404);
  });

  test('DELETE removes a monitor (204), then it is a 404', async () => {
    const { body: made } = await create();
    assert.equal((await call('DELETE', `/monitors/${made.id}`)).status, 204);
    assert.equal((await call('DELETE', `/monitors/${made.id}`)).status, 404);
  });

  test('keyset pagination walks every page exactly once', async () => {
    for (let i = 1; i <= 5; i++) {
      await create({ name: `m${i}`, url: `https://example.com/${i}` });
    }
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const query = cursor ? `?limit=2&after=${cursor}` : '?limit=2';
      const res = await call('GET', `/monitors${query}`);
      assert.equal(res.status, 200);
      seen.push(...res.body.data.map((m) => m.id));
      cursor = res.body.next_cursor;
      pages++;
    } while (cursor !== null);

    assert.equal(pages, 3); // 2 + 2 + 1
    assert.equal(new Set(seen).size, 5); // no repeats
    assert.deepEqual(
      seen,
      [...seen].sort((a, b) => a - b),
    ); // in order
  });

  test('history, uptime and incident endpoints are 404 for an unknown monitor', async () => {
    const paths = [
      '/monitors/99999/checks',
      '/monitors/99999/checks.csv',
      '/monitors/99999/uptime',
      '/monitors/99999/incidents',
    ];
    for (const path of paths) {
      assert.equal((await call('GET', path)).status, 404, path);
    }
  });

  test('GET /status composes one document', async () => {
    const res = await call('GET', '/status');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.monitors));
    assert.ok(Array.isArray(res.body.open_incidents));
    assert.ok(res.body.overall);
  });

  test('SECURITY: SQL injection attempts stay harmless', async () => {
    const evil = "x'); DROP TABLE monitors; --";
    const res = await create({ name: evil, url: 'https://inj.example.com' });
    assert.equal(res.status, 201);
    assert.equal(res.body.name, evil); // stored as plain text, exactly as sent

    // The table still exists and holds the row.
    const { rows } = await pool.query('SELECT name FROM monitors');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].name, evil);

    // Injection in ids and query strings is stopped by validation before it reaches SQL.
    assert.equal((await call('GET', '/monitors/1%20OR%201=1')).status, 400);
    assert.equal((await call('GET', '/monitors?after=1;DROP%20TABLE%20monitors')).status, 400);
    assert.equal((await call('GET', '/incidents?status=open%27%20OR%20%271%27=%271')).status, 400);

    const { rows: still } = await pool.query('SELECT count(*)::int AS n FROM monitors');
    assert.equal(still[0].n, 1);
  });
});
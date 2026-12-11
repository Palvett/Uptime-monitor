import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checksService } from '#src/modules/checks/checks.service.js';
import {
  clearData,
  insertMonitor,
  makeClient,
  pool,
  resetDatabase,
  startApp,
} from './helpers.js';

const pass = (latency) => ({ ok: true, status_code: 200, latency_ms: latency, error: null });
const fail = (error = 'boom') => ({ ok: false, status_code: null, latency_ms: 5, error });

describe('reporting endpoints and database rules', () => {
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
    await pool.end();
  });

  test('check history is keyset paginated, newest first', async () => {
    const m = await insertMonitor('http://example.test/a');
    for (let i = 0; i < 5; i++) await checksService.record(m.id, pass(100 + i));

    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const query = cursor ? `?limit=2&after=${cursor}` : '?limit=2';
      const res = await call('GET', `/monitors/${m.id}/checks${query}`);
      assert.equal(res.status, 200);
      seen.push(...res.body.data.map((c) => c.id));
      cursor = res.body.next_cursor;
      pages++;
    } while (cursor !== null);

    assert.equal(pages, 3); // 2 + 2 + 1
    assert.equal(new Set(seen).size, 5); // no repeats
    assert.deepEqual(
      seen,
      [...seen].sort((x, y) => y - x),
    ); // newest first
  });

  test('CSV export has a header, one line per check, and quotes tricky values', async () => {
    const m = await insertMonitor('http://example.test/csv');
    await checksService.record(m.id, pass(120));
    await checksService.record(m.id, fail('said "no", twice'));

    const res = await call('GET', `/monitors/${m.id}/checks.csv`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/csv/);

    const lines = res.text.trim().split('\n');
    assert.equal(lines[0], 'id,checked_at,ok,status_code,latency_ms,error');
    assert.equal(lines.length, 3);
    assert.ok(res.text.includes('"said ""no"", twice"'));
  });

  test('uptime reports percentage, average and p95 latency', async () => {
    const m = await insertMonitor('http://example.test/uptime');
    for (const latency of [100, 200, 300, 400]) {
      await checksService.record(m.id, pass(latency));
    }
    await checksService.record(m.id, fail());

    const res = await call('GET', `/monitors/${m.id}/uptime?window=24h`);
    assert.equal(res.status, 200);
    assert.equal(res.body.total_checks, 5);
    assert.equal(res.body.successful_checks, 4);
    assert.equal(res.body.uptime_percent, 80);
    assert.equal(res.body.avg_latency_ms, 250); // failures are not counted in latency
    assert.equal(res.body.p95_latency_ms, 385);
  });

  test('uptime for a monitor with no checks returns nulls, not an error', async () => {
    const m = await insertMonitor('http://example.test/empty');

    const res = await call('GET', `/monitors/${m.id}/uptime?window=24h`);
    assert.equal(res.status, 200);
    assert.equal(res.body.total_checks, 0);
    assert.equal(res.body.uptime_percent, null);
    assert.equal(res.body.p95_latency_ms, null);
  });

  test('invalid uptime windows are rejected with 400', async () => {
    const m = await insertMonitor('http://example.test/window');
    for (const window of ['abc', '0h', '1000h', '24', '24x']) {
      const res = await call('GET', `/monitors/${m.id}/uptime?window=${window}`);
      assert.equal(res.status, 400, `window=${window}`);
    }
  });

  test('incident history can be listed, filtered and paginated', async () => {
    const a = await insertMonitor('http://example.test/inc-a', 'a');
    const b = await insertMonitor('http://example.test/inc-b', 'b');

    await checksService.record(a.id, fail()); // opens an incident for a
    await checksService.record(a.id, pass(10)); // resolves it
    await checksService.record(a.id, fail()); // opens a second one for a
    await checksService.record(b.id, fail()); // opens one for b

    const all = await call('GET', '/incidents');
    assert.equal(all.status, 200);
    assert.equal(all.body.data.length, 3);

    const open = await call('GET', '/incidents?status=open');
    assert.equal(open.body.data.length, 2);
    assert.ok(open.body.data.every((i) => i.resolved_at === null));

    const resolved = await call('GET', '/incidents?status=resolved');
    assert.equal(resolved.body.data.length, 1);

    const forA = await call('GET', `/monitors/${a.id}/incidents`);
    assert.equal(forA.status, 200);
    assert.equal(forA.body.data.length, 2);
    assert.ok(forA.body.data.every((i) => i.monitor_id === a.id));

    const page1 = await call('GET', '/incidents?limit=2');
    assert.equal(page1.body.data.length, 2);
    assert.notEqual(page1.body.next_cursor, null);
    const page2 = await call('GET', `/incidents?limit=2&after=${page1.body.next_cursor}`);
    assert.equal(page2.body.data.length, 1);
    assert.equal(page2.body.next_cursor, null);

    const ids = [...page1.body.data, ...page2.body.data].map((i) => i.id);
    assert.equal(new Set(ids).size, 3);
    assert.deepEqual(
      ids,
      [...ids].sort((x, y) => y - x),
    ); // newest first
  });

  test('deleting a monitor removes its checks and incidents', async () => {
    const m = await insertMonitor('http://example.test/cascade');
    await checksService.record(m.id, fail()); // one check and one incident

    assert.equal((await call('DELETE', `/monitors/${m.id}`)).status, 204);

    const { rows } = await pool.query(
      `SELECT (SELECT count(*)::int FROM checks) AS checks,
              (SELECT count(*)::int FROM incidents) AS incidents`,
    );
    assert.equal(rows[0].checks, 0);
    assert.equal(rows[0].incidents, 0);
  });

  test('database constraints enforce the rules', async () => {
    const m = await insertMonitor('http://example.test/constraints');

    // CHECK constraints
    await assert.rejects(
      pool.query('UPDATE monitors SET interval_seconds = 5 WHERE id = $1', [m.id]),
      { code: '23514' },
    );
    await assert.rejects(
      pool.query('UPDATE monitors SET expected_status = 99 WHERE id = $1', [m.id]),
      { code: '23514' },
    );

    // UNIQUE url
    await assert.rejects(
      pool.query('INSERT INTO monitors (name, url) VALUES ($1, $2)', ['dup', m.url]),
      { code: '23505' },
    );

    // FOREIGN KEY
    await assert.rejects(
      pool.query('INSERT INTO checks (monitor_id, ok) VALUES (99999, true)'),
      { code: '23503' },
    );

    // At most one open incident per monitor
    await pool.query("INSERT INTO incidents (monitor_id, cause) VALUES ($1, 'first')", [m.id]);
    await assert.rejects(
      pool.query("INSERT INTO incidents (monitor_id, cause) VALUES ($1, 'second')", [m.id]),
      { code: '23505' },
    );
  });

    test('every timestamp column is TIMESTAMPTZ (time-zone aware)', async () => {
    const { rows } = await pool.query(
      `SELECT table_name, column_name, data_type
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND column_name IN ('created_at', 'checked_at', 'started_at', 'resolved_at')`,
    );
    assert.equal(rows.length, 4);
    for (const r of rows) {
      assert.equal(r.data_type, 'timestamp with time zone', `${r.table_name}.${r.column_name}`);
    }
  });
});
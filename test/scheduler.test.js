import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '#src/modules/checks/scheduler.js';
import { checksService } from '#src/modules/checks/checks.service.js';
import {
  ageChecks,
  clearData,
  createMockTarget,
  insertMonitor,
  makeClient,
  pool,
  resetDatabase,
  startApp,
  waitFor,
} from './helpers.js';

describe('scheduler, failures and incidents', () => {
  let app;
  let call;
  let target;
  let scheduler;

  before(async () => {
    await resetDatabase();
    app = await startApp();
    call = makeClient(app.baseUrl);
    target = await createMockTarget();
  });

  beforeEach(async () => {
    await clearData();
    target.setBehavior('ok');
    scheduler = createScheduler({ tickMs: 50 });
  });

  after(async () => {
    await target.close();
    await app.close();
    await pool.end(); // teardown closes the pool
  });

  // Run one scheduler pass and wait for every check it started to finish.
  const runOnce = async () => {
    await scheduler.tick();
    await scheduler.idle();
  };

  const checksOf = async (monitorId) =>
    (await pool.query('SELECT * FROM checks WHERE monitor_id = $1 ORDER BY id', [monitorId])).rows;

  const incidentsOf = async (monitorId) =>
    (await pool.query('SELECT * FROM incidents WHERE monitor_id = $1 ORDER BY id', [monitorId]))
      .rows;

  test('a non-2xx reply records ok=false with its status code and opens ONE incident', async () => {
    target.setBehavior('error');
    const monitor = await insertMonitor(target.url);

    await runOnce();
    const checks = await checksOf(monitor.id);
    assert.equal(checks.length, 1);
    assert.equal(checks[0].ok, false);
    assert.equal(checks[0].status_code, 500); // we DID get a reply: the wrong status
    assert.match(checks[0].error, /Expected status 200 but got 500/);
    assert.equal((await incidentsOf(monitor.id)).length, 1);

    // Still failing on the next check: there must be no duplicate incident.
    await ageChecks();
    await runOnce();
    assert.equal((await checksOf(monitor.id)).length, 2);
    assert.equal((await incidentsOf(monitor.id)).length, 1);
  });

  test('a timeout records ok=false with NO status code and opens an incident', async () => {
    target.setBehavior('hang');
    const monitor = await insertMonitor(target.url);

    await runOnce();
    const [check] = await checksOf(monitor.id);
    assert.equal(check.ok, false);
    assert.equal(check.status_code, null); // no reply at all
    assert.match(check.error, /Timeout/);
    assert.equal((await incidentsOf(monitor.id)).length, 1);
  });

  test('a network failure (connection refused) is recorded, not thrown', async () => {
    const monitor = await insertMonitor('http://127.0.0.1:1/');

    await runOnce();
    const [check] = await checksOf(monitor.id);
    assert.equal(check.ok, false);
    assert.equal(check.status_code, null);
    assert.match(check.error, /Network error/);
  });

  test('recovery resolves the incident, and a new failure opens a new one', async () => {
    const monitor = await insertMonitor(target.url);

    target.setBehavior('error');
    await runOnce();
    assert.equal((await incidentsOf(monitor.id))[0].resolved_at, null);

    target.setBehavior('ok');
    await ageChecks();
    await runOnce();
    let incidents = await incidentsOf(monitor.id);
    assert.equal(incidents.length, 1);
    assert.notEqual(incidents[0].resolved_at, null);

    target.setBehavior('error');
    await ageChecks();
    await runOnce();
    incidents = await incidentsOf(monitor.id);
    assert.equal(incidents.length, 2);
    assert.equal(incidents[1].resolved_at, null);
  });

  test('simultaneous failures cannot open duplicate incidents', async () => {
    const monitor = await insertMonitor(target.url);
    const failure = { ok: false, status_code: null, latency_ms: 1, error: 'boom' };

    await Promise.all([
      checksService.record(monitor.id, failure),
      checksService.record(monitor.id, failure),
      checksService.record(monitor.id, failure),
    ]);

    assert.equal((await checksOf(monitor.id)).length, 3);
    assert.equal((await incidentsOf(monitor.id)).length, 1);
  });

  test('the scheduler keeps running after failing checks', async () => {
    const bad = await createMockTarget('error');
    try {
      const good = await insertMonitor(target.url, 'good');
      const failing = await insertMonitor(bad.url, 'failing');
      const refused = await insertMonitor('http://127.0.0.1:1/', 'refused');
      const ids = [good.id, failing.id, refused.id];

      const everyMonitorHasChecks = async (n) => {
        for (const id of ids) {
          if ((await checksOf(id)).length < n) return false;
        }
        return true;
      };

      scheduler.start();
      await waitFor(() => everyMonitorHasChecks(1));

      await ageChecks(); // everything is due again
      await waitFor(() => everyMonitorHasChecks(2)); // the loop survived and kept going

      assert.equal((await incidentsOf(failing.id)).length, 1);
      assert.equal((await incidentsOf(refused.id)).length, 1);
      assert.equal((await incidentsOf(good.id)).length, 0);
    } finally {
      await scheduler.stop();
      await bad.close();
    }
  });

  test('GET /status shows the failing monitor and its open incident', async () => {
    target.setBehavior('error');
    const monitor = await insertMonitor(target.url, 'status demo');
    await runOnce();

    const res = await call('GET', '/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.overall, 'degraded');
    assert.equal(res.body.monitors[0].status, 'down');
    assert.equal(res.body.open_incidents.length, 1);
    assert.equal(res.body.open_incidents[0].monitor_id, monitor.id);
  });

  test('uptime aggregates successes and failures', async () => {
    const monitor = await insertMonitor(target.url);

    await runOnce(); // one success
    target.setBehavior('error');
    await ageChecks();
    await runOnce(); // one failure

    const res = await call('GET', `/monitors/${monitor.id}/uptime?window=24h`);
    assert.equal(res.status, 200);
    assert.equal(res.body.total_checks, 2);
    assert.equal(res.body.successful_checks, 1);
    assert.equal(res.body.uptime_percent, 50);
  });
});
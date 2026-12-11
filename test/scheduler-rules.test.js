import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '#src/modules/checks/scheduler.js';
import {
  ageChecks,
  clearData,
  createMockTarget,
  insertMonitor,
  pool,
  resetDatabase,
} from './helpers.js';

describe('scheduler rules', () => {
  let target;
  let scheduler;

  before(async () => {
    await resetDatabase();
    target = await createMockTarget();
  });

  beforeEach(async () => {
    await clearData();
    target.setBehavior('ok');
    scheduler = createScheduler({ tickMs: 50 });
  });

  after(async () => {
    await target.close();
    await pool.end();
  });

  const runOnce = async () => {
    await scheduler.tick();
    await scheduler.idle();
  };

  const countChecks = async (monitorId) =>
    (await pool.query('SELECT count(*)::int AS n FROM checks WHERE monitor_id = $1', [monitorId]))
      .rows[0].n;

  test('a monitor is not checked again before its interval has passed', async () => {
    const monitor = await insertMonitor(target.url); // default interval: 60 seconds

    await runOnce();
    await runOnce();
    assert.equal(await countChecks(monitor.id), 1); // second tick found nothing due

    await ageChecks(); // pretend an hour has passed
    await runOnce();
    assert.equal(await countChecks(monitor.id), 2);
  });

  test('inactive monitors are never checked', async () => {
    const monitor = await insertMonitor(target.url);
    await pool.query('UPDATE monitors SET is_active = false WHERE id = $1', [monitor.id]);

    await runOnce();
    assert.equal(await countChecks(monitor.id), 0);
  });

  test('the expected status code is honoured', async () => {
    const {
      rows: [monitor],
    } = await pool.query(
      'INSERT INTO monitors (name, url, expected_status) VALUES ($1, $2, 500) RETURNING *',
      ['expects 500', target.url],
    );
    target.setBehavior('error'); // the target answers 500, which is what we expect

    await runOnce();

    const {
      rows: [check],
    } = await pool.query('SELECT * FROM checks WHERE monitor_id = $1', [monitor.id]);
    assert.equal(check.ok, true);
    assert.equal(check.status_code, 500);

    const { rows } = await pool.query('SELECT count(*)::int AS n FROM incidents');
    assert.equal(rows[0].n, 0);
  });

  test('deleting a monitor while its check is running does not break the scheduler', async () => {
    target.setBehavior('hang'); // the check runs until it times out
    const monitor = await insertMonitor(target.url);

    await scheduler.tick(); // starts the check but does not wait for it
    await pool.query('DELETE FROM monitors WHERE id = $1', [monitor.id]);
    await scheduler.idle(); // the check finishes after the monitor is gone

    assert.equal(await countChecks(monitor.id), 0);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM incidents');
    assert.equal(rows[0].n, 0);
  });
});
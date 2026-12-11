import { pool } from '#src/config/db.js';
import { ENV } from '#src/config/env.js';
import { logger } from '#src/middlewares/logger.js';
import { performCheck } from './checker.js';
import { checksService } from './checks.service.js';

// A monitor is due if it is active and either was never checked,
// or its last check is older than its interval.
const DUE_SQL = `
  SELECT m.*
  FROM monitors m
  LEFT JOIN LATERAL (
    SELECT c.checked_at
    FROM checks c
    WHERE c.monitor_id = m.id
    ORDER BY c.checked_at DESC
    LIMIT 1
  ) lc ON true
  WHERE m.is_active
    AND (lc.checked_at IS NULL
         OR lc.checked_at + make_interval(secs => m.interval_seconds) <= now())
  ORDER BY lc.checked_at NULLS FIRST
  LIMIT 50`;

export const createScheduler = ({ tickMs = ENV.SCHEDULER_TICK_MS } = {}) => {
  const inFlight = new Set(); // monitor ids with a check currently running
  const pending = new Set(); // promises of running checks (so stop() can wait)
  let timer = null;
  let stopped = true;
  let currentTick = Promise.resolve();

  const runOne = async (monitor) => {
    try {
      const result = await performCheck(monitor);
      const outcome = await checksService.record(monitor.id, result);
      if (outcome?.event === 'opened') {
        logger.warn(`Incident OPENED for monitor ${monitor.id} (${monitor.url}): ${result.error}`);
      } else if (outcome?.event === 'resolved') {
        logger.info(`Incident RESOLVED for monitor ${monitor.id} (${monitor.url})`);
      }
    } catch (err) {
      // Whatever went wrong, it stays inside this one check.
      logger.error(`Check run failed for monitor ${monitor.id}: ${err.message}`);
    } finally {
      inFlight.delete(monitor.id);
    }
  };

  // Finds due monitors and starts their checks. Never throws.
  const tick = async () => {
    try {
      const { rows } = await pool.query(DUE_SQL);
      for (const monitor of rows) {
        if (inFlight.has(monitor.id)) continue;
        inFlight.add(monitor.id);
        const p = runOne(monitor);
        pending.add(p);
        p.finally(() => pending.delete(p));
      }
    } catch (err) {
      logger.error(`Scheduler tick failed: ${err.message}`);
    }
  };

  const loop = async () => {
    currentTick = tick();
    await currentTick;
    if (!stopped) timer = setTimeout(loop, tickMs);
  };

  return {
    tick, // exposed so tests can run one tick without waiting on timers
    idle: () => Promise.allSettled([...pending]),
    start() {
      if (!stopped) return;
      stopped = false;
      logger.info(`Scheduler started (tick every ${tickMs}ms)`);
      loop();
    },
    // Stops scheduling and waits for running checks to finish.
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await currentTick;
      await Promise.allSettled([...pending]);
      logger.info('Scheduler stopped');
    },
  };
};

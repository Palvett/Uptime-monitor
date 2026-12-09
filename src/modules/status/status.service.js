import { pool } from '#src/config/db.js';

export const statusService = {
  async getStatus() {
    const [monitorsResult, incidentsResult] = await Promise.all([
      // Each active monitor plus its most recent check.
      pool.query(
        `SELECT m.id, m.name, m.url,
                lc.checked_at AS last_checked_at,
                lc.ok         AS last_ok,
                lc.status_code,
                lc.latency_ms
         FROM monitors m
         LEFT JOIN LATERAL (
           SELECT checked_at, ok, status_code, latency_ms
           FROM checks
           WHERE monitor_id = m.id
           ORDER BY id DESC
           LIMIT 1
         ) lc ON true
         WHERE m.is_active
         ORDER BY m.id`,
      ),
      pool.query(
        `SELECT i.id, i.monitor_id, m.name AS monitor_name, i.started_at, i.cause
         FROM incidents i
         JOIN monitors m ON m.id = i.monitor_id
         WHERE i.resolved_at IS NULL AND m.is_active
         ORDER BY i.started_at`,
      ),
    ]);

    const monitors = monitorsResult.rows.map((r) => ({
      id: r.id,
      name: r.name,
      url: r.url,
      status: r.last_ok === null ? 'unknown' : r.last_ok ? 'up' : 'down',
      last_checked_at: r.last_checked_at,
      status_code: r.status_code,
      latency_ms: r.latency_ms,
    }));

    const anyDown = monitors.some((m) => m.status === 'down');
    const allUp = monitors.length > 0 && monitors.every((m) => m.status === 'up');

    return {
      generated_at: new Date().toISOString(),
      overall: anyDown ? 'degraded' : allUp ? 'operational' : 'unknown',
      monitors,
      open_incidents: incidentsResult.rows,
    };
  },
};

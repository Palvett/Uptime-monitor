import { pool } from '#src/config/db.js';

export const checksService = {
  // Stores one check result and opens/resolves an incident, all in ONE transaction.
  // Returns { check, incident, event } where event is 'opened', 'resolved' or null.
  async record(monitorId, result) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Lock the monitor row so concurrent checks for it take turns.
      const lock = await client.query('SELECT id FROM monitors WHERE id = $1 FOR UPDATE', [monitorId]);
      if (lock.rowCount === 0) {
        await client.query('ROLLBACK'); // monitor was deleted while the check ran
        return null;
      }

      const {
        rows: [check],
      } = await client.query(
        `INSERT INTO checks (monitor_id, ok, status_code, latency_ms, error)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [monitorId, result.ok, result.status_code, result.latency_ms, result.error],
      );

      let incident = null;
      let event = null;

      if (!result.ok) {
        // If an incident is already open, the unique index makes this a no-op.
        const opened = await client.query(
          `INSERT INTO incidents (monitor_id, cause)
           VALUES ($1, $2)
           ON CONFLICT (monitor_id) WHERE resolved_at IS NULL DO NOTHING
           RETURNING *`,
          [monitorId, result.error],
        );
        if (opened.rowCount === 1) {
          incident = opened.rows[0];
          event = 'opened';
        }
      } else {
        const resolved = await client.query(
          `UPDATE incidents SET resolved_at = now()
           WHERE monitor_id = $1 AND resolved_at IS NULL
           RETURNING *`,
          [monitorId],
        );
        if (resolved.rowCount === 1) {
          incident = resolved.rows[0];
          event = 'resolved';
        }
      }

      await client.query('COMMIT');
      return { check, incident, event };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },
};

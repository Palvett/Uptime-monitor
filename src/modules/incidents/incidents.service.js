import { pool } from '#src/config/db.js';

const MAX_INT = 2147483647;

export const incidentsService = {
  // monitorId and status are optional filters. Newest first, keyset paginated by id.
  async list({ monitorId, status, after, limit }) {
    const { rows } = await pool.query(
      `SELECT id, monitor_id, started_at, resolved_at, cause
       FROM incidents
       WHERE ($1::int IS NULL OR monitor_id = $1::int)
         AND ($2::text IS NULL
              OR ($2::text = 'open' AND resolved_at IS NULL)
              OR ($2::text = 'resolved' AND resolved_at IS NOT NULL))
         AND id < $3
       ORDER BY id DESC
       LIMIT $4`,
      [monitorId ?? null, status ?? null, after ?? MAX_INT, limit + 1],
    );
    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    return { data, next_cursor: hasMore ? data[data.length - 1].id : null };
  },
};

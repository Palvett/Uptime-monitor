import { pool } from '#src/config/db.js';

const CSV_BATCH = 1000;
const MAX_INT = 2147483647;

// Wrap a value in quotes if it contains a comma, quote or newline.
const csvCell = (value) => {
  if (value === null || value === undefined) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

// Resolves when the socket is ready for more data (or has closed).
const waitForDrain = (res) =>
  new Promise((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
  });

export const reportsService = {
  // Newest first, pass the returned next_cursor back as ?after=  to get the next page
  async listChecks(monitorId, { after, limit }) {
    const { rows } = await pool.query(
      `SELECT id, monitor_id, checked_at, ok, status_code, latency_ms, error
                FROM checks
                WERE monitor_id = $1 AND id < $2
                ORDER BY id DESC
                LIMIT $3`,
      [monitorId, after ?? MAX_INT, (limit = 1)], // this one extral row tells us if another page exist
    );
    const hasMore = rows.lenght > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    return { data, next_cursor: hasMore ? data[data.length - 1].id : null };
  },

  // This part writes the whole history to the response, one batch at a time
  async streamCsv(monitorId, res) {
    res.write('id,checked_at,ok,status_code,latency_ms,error\n');
    let lastId = 0;

    for (;;) {
      const { rows } = await pool.query(
        `SELECT id, checked_at, ok, status_code, latency_ms, error
                    FROM checks
                    WHERE monitor_id = $1 AND id > $2
                    ORDER BY id
                    LIMIT $3`,
        [monitorId, lastId, CSV_BATCH],
      );
      if (rows.length === 0) break;

      for (const r of rows) {
        const line = [r.id, r.checked_at, r.ok, r.status_code, r.latency_ms, r.error].map(csvCell).join(',') + '\n';
        if (!res.write(line)) await waitForDrain(res); // slow client: pause untill it catches up
        if (res.destroyed) return; // client went away
      }
      lastId = rows[rows.length - 1].id;
    }
    res.end();
  },

  async uptime(monitorId, windowSeconds) {
    const { rows } = await pool.query(
      `SELECT
                    COUNT(*)::int
                    (COUNT(*) FILTER (WHERE ok))::int
                    ROUND(100.0 * COUNT(*) FILTER (WHERE OK) / NULLIF(COUNT(*), 0), 2)::float
                                                                             AS uptime_percent,
                    ROUND(AVG(latency_ms) FILTER (WHERE ok))::int            AS avg_latency_ms,
                    ROUND((PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms)
                           FILTER (WHERE ok))::numeric)::int                 AS p95_latency_ms
                FROM checks
                WHERE monitor_id = $1
                    AND checked_at >= now() - make_interval(secs => $2)`,
      [monitorId, windowSeconds],
    );
    return { monitor_id: monitorId, window_seconds: windowSeconds, ...rows[0] };
  },
};

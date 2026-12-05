import { pool } from '#src/config/db.js';
import { AppError } from '#src/middlewares/error-handler.js';

const notFound = () => new AppError('Monitor not found', 404);

export const monitorsService = {
  async create({ name, url, interval_seconds, expected_status }) {
    try {
      const { rows } = await pool.query(
        `INSERT INTO monitors (name, url, interval_seconds, expected_status)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [name, url, interval_seconds, expected_status],
      );
      return rows[0];
    } catch (err) {
      // 23505 = unique_violation: this URL is already registered
      if (err.code === '23505') {
        throw new AppError('A monitor for this URL already exists', 409);
      }
      throw err;
    }
  },

  // Keyset pagination: "give me rows after id X", never OFFSET.
  async list({ after, limit }) {
    const { rows } = await pool.query(
      `SELECT * FROM monitors
       WHERE id > $1
       ORDER BY id
       LIMIT $2`,
      [after ?? 0, limit + 1], // fetch one extra row to learn if there is a next page
    );
    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    return { data, next_cursor: hasMore ? data[data.length - 1].id : null };
  },

  async getById(id) {
    const { rows } = await pool.query('SELECT * FROM monitors WHERE id = $1', [id]);
    if (rows.length === 0) throw notFound();
    return rows[0];
  },

  async update(id, { name, interval_seconds, expected_status, is_active }) {
    // COALESCE keeps the old value when a field wasn't sent, so no SQL is built from strings.
    const { rowCount } = await pool.query(
      `UPDATE monitors SET
         name             = COALESCE($2, name),
         interval_seconds = COALESCE($3, interval_seconds),
         expected_status  = COALESCE($4, expected_status),
         is_active        = COALESCE($5, is_active)
       WHERE id = $1`,
      [id, name ?? null, interval_seconds ?? null, expected_status ?? null, is_active ?? null],
    );
    if (rowCount === 0) throw notFound();
  },

  async remove(id) {
    const { rowCount } = await pool.query('DELETE FROM monitors WHERE id = $1', [id]);
    if (rowCount === 0) throw notFound();
  },
};

import { pool } from '#src/config/db.js';

export const healthcheckController = {
  // GET /health
  getHealth: async (_req, res) => {
    const base = { timestamp: new Date().toISOString(), uptime: process.uptime() };
    try {
      await pool.query('SELECT 1');
      res.status(200).json({ status: 'success', message: 'Server is healthy', database: 'up', ...base });
    } catch {
      res.status(503).json({ status: 'error', message: 'Database unavailable', database: 'down', ...base });
    }
  },
};

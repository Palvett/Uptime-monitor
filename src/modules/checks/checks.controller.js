import { monitorsService } from '#src/modules/monitors/monitors.service.js';
import { reportsService } from './reports.service.js';

export const checksController = {
  // GET /monitors/:id/checks
  list: async (req, res) => {
    const { params, query } = req.validated;
    await monitorsService.getById(params.id); // 404 if the monitor doesn't exist
    res.status(200).json(await reportsService.listChecks(params.id, query));
  },

  // GET /monitors/:id/checks.csv
  csv: async (req, res) => {
    const { id } = req.validated.params;
    await monitorsService.getById(id); // must happen BEFORE we start streaming
    res.status(200).set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="monitor-${id}-checks.csv"`,
    });
    try {
      await reportsService.streamCsv(id, res);
    } catch (err) {
      res.destroy(err); // headers are already sent, so we can only cut the connection
    }
  },

  // GET /monitors/:id/uptime
  uptime: async (req, res) => {
    const { params, query } = req.validated;
    await monitorsService.getById(params.id);
    res.status(200).json(await reportsService.uptime(params.id, query.window));
  },
};

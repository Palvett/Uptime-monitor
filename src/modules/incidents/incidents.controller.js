import { monitorsService } from '#src/modules/monitors/monitors.service.js';
import { incidentsService } from './incidents.service.js';

export const incidentsController = {
  // GET /incidents
  list: async (req, res) => {
    res.status(200).json(await incidentsService.list(req.validated.query));
  },

  // GET /monitors/:id/incidents
  listForMonitor: async (req, res) => {
    const { params, query } = req.validated;
    await monitorsService.getById(params.id); // 404 if the monitor doesn't exist
    res.status(200).json(await incidentsService.list({ ...query, monitorId: params.id }));
  },
};

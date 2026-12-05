import { monitorsService } from './monitors.service.js';

export const monitorsController = {
  // POST /monitors
  create: async (req, res) => {
    const monitor = await monitorsService.create(req.validated.body);
    res.status(201).location(`/monitors/${monitor.id}`).json(monitor);
  },

  // GET /monitors
  list: async (req, res) => {
    res.status(200).json(await monitorsService.list(req.validated.query));
  },

  // GET /monitors/:id
  getById: async (req, res) => {
    res.status(200).json(await monitorsService.getById(req.validated.params.id));
  },

  // PATCH /monitors/:id
  update: async (req, res) => {
    await monitorsService.update(req.validated.params.id, req.validated.body);
    res.status(204).end();
  },

  // DELETE /monitors/:id
  remove: async (req, res) => {
    await monitorsService.remove(req.validated.params.id);
    res.status(204).end();
  },
};

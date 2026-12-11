import { statusService } from './status.service.js';

export const statusController = {
  // GET /status
  get: async (_req, res) => {
    res.status(200).json(await statusService.getStatus());
  },
};

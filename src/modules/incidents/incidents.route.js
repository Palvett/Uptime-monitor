import { Router } from 'express';
import { validate } from '#src/middlewares/validate.js';
import { incidentsController } from './incidents.controller.js';
import { listIncidentsSchema, monitorIncidentsSchema } from './incidents.schema.js';

const router = Router();

router.get('/incidents', validate(listIncidentsSchema), incidentsController.list);
router.get('/monitors/:id/incidents', validate(monitorIncidentsSchema), incidentsController.listForMonitor);

export default router;

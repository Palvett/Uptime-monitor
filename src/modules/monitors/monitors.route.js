import { Router } from 'express';
import { validate } from '#src/middlewares/validate.js';
import { monitorsController } from './monitors.controller.js';
import { createMonitorSchema, listMonitorsSchema, monitorIdSchema, updateMonitorSchema } from './monitors.schema.js';

const router = Router();

router.post('/monitors', validate(createMonitorSchema), monitorsController.create);
router.get('/monitors', validate(listMonitorsSchema), monitorsController.list);
router.get('/monitors/:id', validate(monitorIdSchema), monitorsController.getById);
router.patch('/monitors/:id', validate(updateMonitorSchema), monitorsController.update);
router.delete('/monitors/:id', validate(monitorIdSchema), monitorsController.remove);

export default router;

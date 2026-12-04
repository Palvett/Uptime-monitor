import { Router } from 'express';
import { validate } from '#src/middlewares/validate.js';
import { checksController } from './checks.controller.js';
import { checksCsvSchema, listChecksSchema, uptimeSchema } from './checks.schema.js';

const router = Router();

router.get('/monitors/:id/checks', validate(listChecksSchema), checksController.list);
router.get('/monitors/:id/checks.csv', validate(checksCsvSchema), checksController.csv);
router.get('/monitors/:id/uptime', validate(uptimeSchema), checksController.uptime);

export default router;

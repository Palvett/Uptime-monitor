import { Router } from 'express';
import { statusController } from './status.controller.js';

const router = Router();

router.get('/status', statusController.get);

export default router;

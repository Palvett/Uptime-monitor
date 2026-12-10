import { readFileSync } from 'node:fs';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';

const spec = parse(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));

const router = Router();

router.get('/openapi.json', (_req, res) => {
  res.status(200).json(spec);
});
router.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));

export default router;

import { z } from 'zod';

const MAX_INT = 2147483647;

const idParams = z.object({
  id: z.coerce.number().int().min(1).max(MAX_INT),
});

// "24h" -> 86400 seconds, "7d" -> 604800 seconds
const windowParam = z
  .string()
  .regex(/^[1-9]\d{0,2}[hd]$/, 'Use a window like 1h, 24h or 7d')
  .default('24h')
  .transform((w) => {
    const n = parseInt(w, 10);
    return w.endsWith('d') ? n * 86400 : n * 3600;
  });

export const listChecksSchema = z.object({
  params: idParams,
  query: z.object({
    after: z.coerce.number().int().min(1).max(MAX_INT).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
});

export const checksCsvSchema = z.object({ params: idParams });

export const uptimeSchema = z.object({
  params: idParams,
  query: z.object({ window: windowParam }),
});

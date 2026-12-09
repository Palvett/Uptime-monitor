import { z } from 'zod';

const MAX_INT = 2147483647;

const idParams = z.object({
  id: z.coerce.number().int().min(1).max(MAX_INT),
});

const listQuery = z.object({
  after: z.coerce.number().int().min(1).max(MAX_INT).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['open', 'resolved']).optional(),
});

export const listIncidentsSchema = z.object({ query: listQuery });

export const monitorIncidentsSchema = z.object({
  params: idParams,
  query: listQuery,
});

import { z } from 'zod';

const MAX_INT = 2147483647; // largest value a Postgres INTEGER can hold

const name = z.string().trim().min(1).max(120);
const url = z.url({ protocol: /^https?$/ }); // only http(s) allowed
const intervalSeconds = z.number().int().min(10).max(3600);
const expectedStatus = z.number().int().min(100).max(599);

const idParams = z.object({
  id: z.coerce.number().int().min(1).max(MAX_INT),
});

export const createMonitorSchema = z.object({
  body: z.strictObject({
    name,
    url,
    interval_seconds: intervalSeconds.default(60),
    expected_status: expectedStatus.default(200),
  }),
});

export const updateMonitorSchema = z.object({
  params: idParams,
  body: z
    .strictObject({
      name,
      interval_seconds: intervalSeconds,
      expected_status: expectedStatus,
      is_active: z.boolean(),
    })
    .partial()
    .refine((body) => Object.keys(body).length > 0, {
      message: 'Provide at least one field to update',
    }),
});

export const monitorIdSchema = z.object({ params: idParams });

export const listMonitorsSchema = z.object({
  query: z.object({
    after: z.coerce.number().int().min(0).max(MAX_INT).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

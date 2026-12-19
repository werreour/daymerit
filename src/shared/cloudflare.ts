import * as z from 'zod';

const quantity = z.number().nonnegative();
const daily = <T extends z.ZodRawShape>(shape: T) =>
  z
    .array(z.object({ day: z.iso.date(), ...shape }))
    .max(30)
    .default([]);
export const workerTotals = z.object({
  requests: quantity,
  errors: quantity,
  daily: daily({ requests: quantity, errors: quantity }),
});
export const databaseTotals = z.object({
  daily: daily({ rowsRead: quantity, rowsWritten: quantity }),
  rowsRead: quantity,
  rowsWritten: quantity,
  readQueries: quantity,
  writeQueries: quantity,
  peakBytes: quantity.nullable(),
});
export const cloudflareStats = z.object({
  configured: z.boolean(),
  worker: workerTotals.nullable(),
  database: databaseTotals.nullable(),
});
export type CloudflareStats = z.infer<typeof cloudflareStats>;

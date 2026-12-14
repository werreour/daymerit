import { z } from 'zod';
import { readCloudflare } from '../../src/server/use-cases/cloudflare.js';
import { periodSchema } from '../../src/shared/stats.js';

async function check() {
  const config = z
    .object({
      CF_ANALYTICS_API_TOKEN: z.string().trim().min(1),
      CF_ANALYTICS_ACCOUNT_ID: z.string().trim().min(1),
      CF_ANALYTICS_WORKER: z.string().trim().min(1),
      CF_ANALYTICS_DATABASE_ID: z.string().trim().min(1),
    })
    .safeParse(process.env);
  if (!config.success) {
    console.error('Check the CF_ANALYTICS_* fields in .env.');
    process.exitCode = 1;
    return;
  }
  for (const days of periodSchema.options) {
    const data = await readCloudflare(config.data, days);
    console.log(`${days}d`, {
      worker: data.worker !== null,
      d1: data.database !== null,
    });
    if (!data.worker || !data.database) {
      process.exitCode = 1;
    }
  }
}
await check().catch(() => {
  console.error('Could not check Cloudflare analytics.');
  process.exitCode = 1;
});

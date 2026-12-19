import { and, eq, sql } from 'drizzle-orm';
import type { Env } from '../core/types.js';
import { database } from './orm/client.js';
import { dailyCampaigns, dailyReferrers } from './orm/schema.js';
import { reserveD1Limits } from './rate-limits.js';

// Existing labels only need a primary-key lookup. Reserve slots for new labels
// atomically, so concurrent arrivals cannot all spend the last slot.
export async function admitMetric(
  env: Env,
  kind: 'campaign' | 'arrival',
  label: string,
  ip: string,
) {
  const db = database(env);
  const known =
    kind === 'campaign'
      ? db
          .select({ day: dailyCampaigns.day })
          .from(dailyCampaigns)
          .where(and(eq(dailyCampaigns.day, sql`CURRENT_DATE`), eq(dailyCampaigns.tag, label)))
      : db
          .select({ day: dailyReferrers.day })
          .from(dailyReferrers)
          .where(and(eq(dailyReferrers.day, sql`CURRENT_DATE`), eq(dailyReferrers.source, label)));
  const existing = await known.get();
  if (existing) {
    return true;
  }
  const now = Date.now();
  const day = Math.floor(now / 86_400_000);
  const result = await reserveD1Limits(
    env,
    [
      {
        key: `metric:${kind}:${day}:${ip}`,
        limit: 5,
        seconds: 86400,
      },
    ],
    { now },
  );
  return result.allowed;
}

import { admitMetric } from './metric-limits.js';
import { insertWhen } from './orm/insert-when.js';
import { databaseNow } from './orm/dates.js';
import { and, eq, gt, isNotNull, ne, sql } from 'drizzle-orm';
import { campaignMetric, campaignVisit, type BrowserStep } from '../../shared/campaign.js';
import { hash } from '../core/crypto.js';
import type { Env } from '../core/types.js';
import { collectUsage } from './usage.js';
import { dailyCampaigns as campaigns, campaignVisits as visits } from './orm/schema.js';
import { database, prepareSql } from './orm/client.js';

export async function visitDigest(env: Env, input: unknown) {
  const parsed = campaignVisit.safeParse(input);
  if (!collectUsage(env) || !parsed.success) {
    return null;
  }
  return hash(`visit:${parsed.data.tag}:${parsed.data.visit}`);
}

export async function countVisit(env: Env, input: unknown, ip?: string) {
  const visit = campaignMetric.safeParse(input);
  if (!visit.success) {
    return;
  }
  const digest = await visitDigest(env, visit.data);
  if (!digest) {
    return;
  }
  const { tag, steps, landing } = visit.data;
  if (steps) {
    return recordSteps(env, digest, steps);
  }
  if (ip) {
    const allowed = await admitMetric(env, 'campaign', tag, ip);
    if (!allowed) {
      return;
    }
  }
  // At most 100 label rows per UTC day. Stay below the daily receipt cleanup capacity.
  const db = database(env);
  const available = db
    .select({
      allowed: sql`coalesce(sum(${campaigns.views}),0)<100000 AND (count(*)<100 OR max(${campaigns.tag}=${tag})=1)`,
    })
    .from(campaigns)
    .where(eq(campaigns.day, sql`CURRENT_DATE`));
  const insert = insertWhen(
    visits,
    { digest, tag, steps: landing ? '{}' : null, expires_at: sql`${databaseNow}+86400000` },
    sql`${available}`,
  );
  await db.run(sql`${insert} ON CONFLICT(digest) DO NOTHING`);
}

async function recordSteps(env: Env, digest: string, steps: BrowserStep[]) {
  const stepsSet = Object.fromEntries(steps.map((step) => [step, 1]));
  if (stepsSet.scroll || stepsSet.click) {
    stepsSet.engaged = 1;
  }
  const flags = JSON.stringify(stepsSet);
  const merged = sql<string>`json_patch(${visits.steps},${flags})`;
  await database(env)
    .update(visits)
    .set({ steps: merged })
    .where(
      and(
        eq(visits.digest, digest),
        gt(visits.expires_at, databaseNow),
        isNotNull(visits.steps),
        ne(visits.steps, merged),
      ),
    );
}

// Only consume a visit after a newly inserted user, in that same transaction.
// Expired, replayed and fabricated references cannot create conversions.
export function signupStatements(env: Env, digest?: string | null) {
  if (!digest || !collectUsage(env)) {
    return [];
  }
  const db = database(env);
  const visit = db
    .select({ day: visits.day, tag: visits.tag })
    .from(visits)
    .where(
      and(eq(visits.digest, digest), eq(visits.converted, 0), gt(visits.expires_at, databaseNow)),
    );
  const changed = sql`changes()=1`;
  return [
    prepareSql(
      env,
      db
        .update(campaigns)
        .set({ signups: sql`${campaigns.signups}+1` })
        .where(and(changed, sql`(${campaigns.day},${campaigns.tag})=${visit}`)),
    ),
    prepareSql(
      env,
      db
        .update(visits)
        .set({ converted: 1 })
        .where(and(eq(visits.digest, digest), changed)),
    ),
  ];
}

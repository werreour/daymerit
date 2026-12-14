import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  statsAccountId,
  periodStart,
  serviceStats,
  type Channel,
  type Period,
} from '../../shared/stats.js';
import type { Env } from '../core/types.js';
import { linkedAccounts, users } from './orm/schema.js';
import { database, prepareSql } from './orm/client.js';

export function statsOwner(env: Env) {
  if (
    env.DEPLOY_ENV === 'preview' ||
    !env.STATS_ACCOUNT_ID ||
    env.STATS_ACCOUNT_ID === 'disabled'
  ) {
    return null;
  }
  return statsAccountId.safeParse(env.STATS_ACCOUNT_ID).data ?? null;
}

export async function isStatsTelegramOwner(env: Env, sender: string | null) {
  const owner = statsOwner(env);
  if (!owner || !sender) {
    return false;
  }
  const link = await database(env)
    .select({ id: users.id })
    .from(linkedAccounts)
    .innerJoin(users, eq(users.id, linkedAccounts.user_id))
    .where(
      and(
        eq(linkedAccounts.provider, 'telegram'),
        eq(linkedAccounts.provider_id, sender),
        eq(users.id, owner),
      ),
    )
    .get();
  return Boolean(link);
}

export class Usage {
  constructor(
    private readonly env: Env,
    private readonly userId: string,
    private readonly channel: Channel,
  ) {}

  // Append only after the actual insert (or its new idempotency receipt).
  additions(): D1PreparedStatement[] {
    if (!statsOwner(this.env)) {
      return [];
    }
    return [
      prepareSql(
        this.env,
        sql`
 INSERT INTO daily_usage(user_id,channel,additions)
 SELECT ${this.userId},${this.channel},1 WHERE changes()>0
 ON CONFLICT(day,user_id,channel) DO UPDATE SET additions=additions+1`,
      ),
    ];
  }

  // Repeated reads in the same channel are a no-op. A cost-only row never counts as active.
  async record(kind: 'read' | 'cost', ticks = 0) {
    if (!statsOwner(this.env)) {
      return;
    }
    const read = kind === 'read' ? 1 : 0;
    try {
      await prepareSql(
        this.env,
        sql`
 INSERT INTO daily_usage(user_id,channel,did_read,usd_ticks)
 SELECT id,${this.channel},${read},${ticks} FROM users WHERE id=${this.userId}
 ON CONFLICT(day,user_id,channel) DO UPDATE SET
 did_read=max(did_read,excluded.did_read),usd_ticks=usd_ticks+excluded.usd_ticks
 WHERE did_read<excluded.did_read OR excluded.usd_ticks>0`,
      ).run();
    } catch {
      console.warn('Usage counter unavailable');
    }
  }
}

const price = z.object({ usage: z.object({ cost_in_usd_ticks: z.int().positive() }) });
export async function recordCharge(usage: Usage, payload: unknown) {
  const result = price.safeParse(payload);
  if (result.success) {
    await usage.record('cost', result.data.usage.cost_in_usd_ticks);
  }
}

function reportTotal(rows: unknown[]) {
  return rows.length ? z.object({ total: z.number().nonnegative() }).parse(rows[0]).total : 0;
}

// Keep identifiers in D1, even when ranking accounts across channels and days.
export async function readServiceStats(env: Env, period: Period = '30') {
  const today = new Date().toISOString().slice(0, 10);
  const window = sql`day BETWEEN ${periodStart(today, period)} AND ${today}`;
  const hasIdentity = sql`(EXISTS(SELECT 1 FROM account_emails a WHERE a.user_id=u.id)
 OR EXISTS(SELECT 1 FROM linked_accounts l WHERE l.user_id=u.id AND l.provider='telegram'))`;
  const person = sql`EXISTS(SELECT 1 FROM users u WHERE u.id=daily_usage.user_id AND u.service=0 AND ${hasIdentity})`;
  const [accounts, days, breakdown, top, campaigns, active, totals, referrers] = await env.DB.batch(
    [
      prepareSql(
        env,
        sql`SELECT count(*) FILTER(WHERE u.service=0) AS accounts,
 count(*) FILTER(WHERE u.service=1) AS services FROM users u WHERE ${hasIdentity}`,
      ),
      prepareSql(
        env,
        sql`SELECT day,count(DISTINCT user_id) AS active FROM daily_usage
 WHERE ${window} AND ${person} AND (did_read OR additions>0) GROUP BY day ORDER BY day`,
      ),
      prepareSql(
        env,
        sql`SELECT day,channel,count(*) AS active,sum(did_read) AS readers,
 sum(additions>0) AS creators,sum(additions) AS additions FROM daily_usage
 WHERE ${window} AND ${person} AND (did_read OR additions>0) GROUP BY day,channel`,
      ),
      prepareSql(
        env,
        sql`SELECT sum(usd_ticks) / 10000000000.0 AS usd,
 sum(sum(usd_ticks)) OVER () / 10000000000.0 AS total FROM daily_usage
 WHERE ${window} AND ${person} AND usd_ticks>0 GROUP BY user_id ORDER BY sum(usd_ticks) DESC LIMIT 3`,
      ),
      prepareSql(
        env,
        sql`SELECT tag,sum(views) AS views,sum(signups) AS signups FROM daily_campaigns
 WHERE ${window} GROUP BY tag ORDER BY views DESC,tag LIMIT 100`,
      ),
      prepareSql(
        env,
        sql`SELECT count(DISTINCT user_id) AS active FROM daily_usage
 WHERE ${window} AND ${person} AND (did_read OR additions>0)`,
      ),
      prepareSql(
        env,
        sql`SELECT channel,count(DISTINCT user_id) AS active,
 count(DISTINCT user_id) FILTER(WHERE did_read=1) AS readers,
 count(DISTINCT user_id) FILTER(WHERE additions>0) AS creators,sum(additions) AS additions
 FROM daily_usage WHERE ${window} AND ${person} AND (did_read OR additions>0) GROUP BY channel`,
      ),
      prepareSql(
        env,
        sql`SELECT source AS name,sum(hits) AS count,sum(sum(hits)) OVER () AS total
 FROM daily_referrers WHERE ${window} GROUP BY source ORDER BY count DESC,source LIMIT 5`,
      ),
    ],
  );
  return serviceStats.parse({
    referrers: { total: reportTotal(referrers?.results ?? []), sources: referrers?.results },
    totalUsd: reportTotal(top?.results ?? []),
    today,
    period,
    ...z.object({ active: z.number() }).parse(active?.results[0]),
    totals: totals?.results,
    ...z.object({ accounts: z.number(), services: z.number() }).parse(accounts?.results[0]),
    campaigns: campaigns?.results,
    days: days?.results,
    breakdown: breakdown?.results,
    topUsd: top?.results.map((row) => z.object({ usd: z.number() }).parse(row).usd),
  });
}

export async function pruneUsage(env: Env) {
  // Run with five-minute maintenance so even busy days drain in small batches.
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM campaign_visits WHERE digest IN (SELECT digest FROM campaign_visits WHERE expires_at<=unixepoch() ORDER BY expires_at LIMIT 500)`,
    ),
    env.DB.prepare(
      `DELETE FROM daily_campaigns WHERE (day,tag) IN (SELECT day,tag FROM daily_campaigns WHERE day<date('now','-29 days') ORDER BY day LIMIT 500)`,
    ),
    env.DB.prepare(`DELETE FROM daily_referrers WHERE (day,source) IN
 (SELECT day,source FROM daily_referrers WHERE day<date('now','-29 days') ORDER BY day LIMIT 500)`),
    env.DB.prepare(`DELETE FROM daily_usage WHERE (day,user_id,channel) IN
 (SELECT day,user_id,channel FROM daily_usage WHERE day<date('now','-29 days') ORDER BY day LIMIT 500)`),
  ]);
}

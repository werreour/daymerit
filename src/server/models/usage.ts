import { and, between, count, countDistinct, desc, eq, exists, gt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  statsAccountId,
  periodStart,
  serviceStats,
  type Channel,
  type Period,
} from '../../shared/stats.js';
import type { Env } from '../core/types.js';
import {
  accountEmails,
  linkedAccounts,
  users,
  dailyUsage as usage,
  dailyCampaigns as campaigns,
  dailyReferrers as referrals,
} from './orm/schema.js';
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
        eq(users.terms_accepted, true),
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

function usageFilters(db: ReturnType<typeof database>, start: string, today: string) {
  const hasIdentity = or(
    exists(
      db
        .select({ one: sql`1` })
        .from(accountEmails)
        .where(eq(accountEmails.user_id, users.id)),
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(linkedAccounts)
        .where(and(eq(linkedAccounts.user_id, users.id), eq(linkedAccounts.provider, 'telegram'))),
    ),
  );
  const person = exists(
    db
      .select({ one: sql`1` })
      .from(users)
      .where(and(eq(users.id, usage.user_id), eq(users.service, false), hasIdentity)),
  );
  const eligible = and(between(usage.day, start, today), person);
  const activity = and(eligible, or(eq(usage.did_read, 1), gt(usage.additions, 0)));
  return { hasIdentity, eligible, activity };
}

const spend = sql<number>`sum(${usage.usd_ticks}) / 10000000000.0`;
const views = sql<number>`sum(${campaigns.views})`;
const hits = sql<number>`sum(${referrals.hits})`;
// Rank across days and channels without returning identifiers to the Worker.
export async function readServiceStats(env: Env, period: Period = '30') {
  const today = new Date().toISOString().slice(0, 10);
  const start = periodStart(today, period);
  const db = database(env);
  const { hasIdentity, eligible, activity } = usageFilters(db, start, today);
  const activeUsers = countDistinct(usage.user_id);
  const additions = sql<number>`sum(${usage.additions})`;
  const [accounts, days, breakdown, top, tags, active, totals, sources] = await db.batch([
    db
      .select({
        accounts: sql<number>`count(*) filter(where ${users.service}=0)`,
        services: sql<number>`count(*) filter(where ${users.service}=1)`,
      })
      .from(users)
      .where(hasIdentity),
    db
      .select({ day: usage.day, active: activeUsers })
      .from(usage)
      .where(activity)
      .groupBy(usage.day)
      .orderBy(usage.day),
    db
      .select({
        day: usage.day,
        channel: usage.channel,
        active: count(),
        readers: sql<number>`sum(${usage.did_read})`,
        creators: sql<number>`sum(${usage.additions}>0)`,
        additions,
      })
      .from(usage)
      .where(activity)
      .groupBy(usage.day, usage.channel),
    db
      .select({
        usd: spend,
        total: sql<number>`sum(sum(${usage.usd_ticks})) over () / 10000000000.0`,
      })
      .from(usage)
      .where(and(eligible, gt(usage.usd_ticks, 0)))
      .groupBy(usage.user_id)
      .orderBy(desc(spend))
      .limit(3),
    db
      .select({ tag: campaigns.tag, views, signups: sql<number>`sum(${campaigns.signups})` })
      .from(campaigns)
      .where(between(campaigns.day, start, today))
      .groupBy(campaigns.tag)
      .orderBy(desc(views), campaigns.tag)
      .limit(100),
    db.select({ active: activeUsers }).from(usage).where(activity),
    db
      .select({
        channel: usage.channel,
        active: activeUsers,
        readers: sql<number>`${activeUsers} filter(where ${usage.did_read}=1)`,
        creators: sql<number>`${activeUsers} filter(where ${usage.additions}>0)`,
        additions,
      })
      .from(usage)
      .where(activity)
      .groupBy(usage.channel),
    db
      .select({
        name: referrals.source,
        count: hits,
        total: sql<number>`sum(sum(${referrals.hits})) over ()`,
      })
      .from(referrals)
      .where(between(referrals.day, start, today))
      .groupBy(referrals.source)
      .orderBy(desc(hits), referrals.source)
      .limit(5),
  ]);
  return serviceStats.parse({
    referrers: { total: sources[0]?.total ?? 0, sources },
    totalUsd: top[0]?.total ?? 0,
    today,
    period,
    ...active[0],
    totals,
    ...accounts[0],
    campaigns: tags,
    days,
    breakdown,
    topUsd: top.map((row) => row.usd),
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

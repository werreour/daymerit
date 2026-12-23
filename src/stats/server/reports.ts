import {
  and,
  between,
  count,
  countDistinct,
  desc,
  eq,
  exists,
  gt,
  inArray,
  or,
  sql,
} from 'drizzle-orm';
import { campaignStep, type CampaignStep } from '../../shared/campaign.js';
import { periodStart, serviceStats, type Period } from '../../shared/stats.js';
import type { Env } from '../../server/core/types.js';
import {
  accountEmails,
  linkedAccounts,
  previewRelease,
  users,
  dailyUsage as usage,
  dailyCampaigns as campaigns,
  dailyCampaignSteps as steps,
  dailyReferrers as referrals,
} from '../../server/models/orm/schema.js';
import { database } from '../../server/models/orm/client.js';

// App-only releases reset preview accounts and generation together. Resolve both
// from the active database so a standalone dashboard never pins an old account.
export function previewDashboard(env: Env, admin: string) {
  return database(env)
    .select({ owner: users.id, generation: previewRelease.generation })
    .from(previewRelease)
    .innerJoin(
      linkedAccounts,
      and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.provider_id, admin)),
    )
    .innerJoin(users, eq(users.id, linkedAccounts.user_id))
    .where(and(eq(previewRelease.id, 1), eq(users.terms_accepted, true)))
    .get();
}

export async function isStatsTelegramOwner(env: Env, sender: string | null) {
  const owner = env.dashboard?.owner;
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
        .where(eq(linkedAccounts.user_id, users.id)),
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
function campaignSteps(db: ReturnType<typeof database>, start: string, today: string) {
  const topTags = db
    .select({ tag: campaigns.tag })
    .from(campaigns)
    .where(between(campaigns.day, start, today))
    .groupBy(campaigns.tag)
    .orderBy(desc(views), campaigns.tag)
    .limit(100);
  return db
    .select({ tag: steps.tag, step: steps.step, visits: sql<number>`sum(${steps.visits})` })
    .from(steps)
    .where(
      and(
        between(steps.day, start, today),
        inArray(steps.tag, topTags),
        inArray(steps.step, campaignStep.options),
      ),
    )
    .groupBy(steps.tag, steps.step);
}
function withSteps(
  tags: { tag: string; views: number; signups: number }[],
  progress: { tag: string; step: CampaignStep; visits: number }[],
) {
  const byTag = new Map<string, Partial<Record<CampaignStep, number>>>();
  for (const { tag, step, visits } of progress) {
    const counts = byTag.get(tag) ?? {};
    counts[step] = visits;
    byTag.set(tag, counts);
  }
  return tags.map((row) => {
    const counts = byTag.get(row.tag);
    return counts ? { ...row, steps: counts } : row;
  });
}

// Rank across days and channels without returning identifiers to the Worker.
export async function readServiceStats(env: Env, period: Period = '30') {
  const today = new Date().toISOString().slice(0, 10);
  const start = periodStart(today, period);
  const db = database(env);
  const { hasIdentity, eligible, activity } = usageFilters(db, start, today);
  const activeUsers = countDistinct(usage.user_id);
  const additions = sql<number>`sum(${usage.additions})`;
  const [accounts, days, breakdown, top, tags, active, totals, sources, progress] = await db.batch([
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
    campaignSteps(db, start, today),
  ]);
  return serviceStats.parse({
    referrers: { total: sources[0]?.total ?? 0, sources },
    totalUsd: top[0]?.total ?? 0,
    today,
    period,
    ...active[0],
    totals,
    ...accounts[0],
    campaigns: withSteps(tags, progress),
    days,
    breakdown,
    topUsd: top.map((row) => row.usd),
  });
}

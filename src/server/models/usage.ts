import { databaseNow } from './orm/dates.js';
import { eq, inArray, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Channel } from '../../shared/stats.js';
import type { Env } from '../core/types.js';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import {
  users,
  dailyUsage as usage,
  dailyCampaigns,
  dailyReferrers,
  campaignVisits,
} from './orm/schema.js';
import { database } from './orm/client.js';

export function collectUsage(env: Env) {
  return env.DEPLOY_ENV !== 'preview' && env.COLLECT_USAGE === 'true';
}
export class Usage {
  constructor(
    private readonly env: Env,
    private readonly userId: string,
    private readonly channel: Channel,
  ) {}

  // This conditional SELECT has no FROM clause. Reading a table just to
  // check the preceding insert's changes() would add a lookup per event.
  additions() {
    if (!collectUsage(this.env)) {
      return [];
    }
    return [
      database(this.env)
        .insert(usage)
        .select(sql`SELECT CURRENT_DATE,${this.userId},${this.channel},0,1,0 WHERE changes()>0`)
        .onConflictDoUpdate({
          target: [usage.day, usage.user_id, usage.channel],
          set: { additions: sql`${usage.additions}+1` },
        }),
    ];
  }

  // Repeated reads in the same channel are a no-op. A cost-only row never counts as active.
  async record(kind: 'read' | 'cost', ticks = 0) {
    if (!collectUsage(this.env)) {
      return;
    }
    const read = kind === 'read' ? 1 : 0;
    try {
      const db = database(this.env);
      await db
        .insert(usage)
        .select((qb) =>
          qb
            .select({
              day: sql<string>`CURRENT_DATE`.as('day'),
              user_id: users.id,
              channel: sql<Channel>`${this.channel}`.as('channel'),
              did_read: sql<number>`${read}`.as('did_read'),
              additions: sql<number>`0`.as('additions'),
              usd_ticks: sql<number>`${ticks}`.as('usd_ticks'),
            })
            .from(users)
            .where(eq(users.id, this.userId)),
        )
        .onConflictDoUpdate({
          target: [usage.day, usage.user_id, usage.channel],
          set: {
            did_read: sql`max(${usage.did_read},excluded.did_read)`,
            usd_ticks: sql`${usage.usd_ticks}+excluded.usd_ticks`,
          },
          setWhere: sql`${usage.did_read}<excluded.did_read OR excluded.usd_ticks>0`,
        })
        .run();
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

const PAGE_SIZE = 500;

export async function pruneUsage(env: Env) {
  const db = database(env);
  const visits = db
    .select({ digest: campaignVisits.digest })
    .from(campaignVisits)
    .where(lte(campaignVisits.expires_at, databaseNow))
    .orderBy(campaignVisits.expires_at)
    .limit(PAGE_SIZE);

  // The daily tables are WITHOUT ROWID. Delete only the selected composite
  // keys so a single busy day cannot expand a page past the batch limit.
  function pruneDays(
    table: typeof usage | typeof dailyCampaigns | typeof dailyReferrers,
    keys: Record<string, AnySQLiteColumn>,
  ) {
    const page = db
      .select(keys)
      .from(table)
      .where(lt(table.day, sql`date('now','-29 days')`))
      .orderBy(table.day)
      .limit(PAGE_SIZE);
    const tuple = sql`(${sql.join(Object.values(keys), sql`, `)})`;
    return db.delete(table).where(inArray(tuple, page));
  }

  await db.batch([
    db.delete(campaignVisits).where(inArray(campaignVisits.digest, visits)),
    pruneDays(dailyCampaigns, { day: dailyCampaigns.day, tag: dailyCampaigns.tag }),
    pruneDays(dailyReferrers, { day: dailyReferrers.day, source: dailyReferrers.source }),
    pruneDays(usage, { day: usage.day, user: usage.user_id, channel: usage.channel }),
  ]);
}

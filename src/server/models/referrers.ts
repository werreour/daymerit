import { and, count, eq, exists, notInArray, sql } from 'drizzle-orm';
import { getDomain, parse } from 'tldts';
import { z } from 'zod';
import type { Env } from '../core/types.js';
import { dailyReferrers as referrals } from './orm/schema.js';
import { database } from './orm/client.js';

const referrer = z.string().max(4096).pipe(z.httpUrl());
export function sourceDomain(header: string | null, hostname: string) {
  const result = referrer.safeParse(header);
  if (!result.success) {
    return 'Direct / unknown';
  }
  const url = new URL(result.data);
  const { domain, isIcann } = parse(url.hostname);
  // Distinguish tenants on shared hosts without retaining a tenant's subdomain.
  const options = { allowPrivateDomains: true };
  const site = getDomain(hostname, options);
  if (hostname === url.hostname || (site && getDomain(url.hostname, options) === site)) {
    return 'Internal';
  }
  if (!isIcann || !domain || domain.length > 253 || url.username || url.password) {
    return 'Direct / unknown';
  }
  return domain;
}

export async function countReferrer(env: Env, source: string) {
  // Bound distinct untrusted keys while preserving the denominator for every day.
  const db = database(env);
  const today = eq(referrals.day, sql`CURRENT_DATE`);
  const known = exists(
    db
      .select({ one: sql`1` })
      .from(referrals)
      .where(and(today, eq(referrals.source, source))),
  );
  const distinct = db
    .select({ total: count() })
    .from(referrals)
    .where(and(today, notInArray(referrals.source, ['Internal', 'Direct / unknown', 'Other'])));
  const label =
    source === 'Internal' || source === 'Direct / unknown'
      ? source
      : sql`CASE WHEN ${known} OR ${distinct}<100 THEN ${source} ELSE 'Other' END`;
  await db
    .insert(referrals)
    .values({ source: label, hits: 1 })
    .onConflictDoUpdate({
      target: [referrals.day, referrals.source],
      set: { hits: sql`${referrals.hits}+1` },
    })
    .run();
}

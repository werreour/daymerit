import { sql } from 'drizzle-orm';
import { getDomain, parse } from 'tldts';
import { z } from 'zod';
import type { Env } from '../core/types.js';
import { prepareSql } from './orm/client.js';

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
  await prepareSql(
    env,
    sql`
    INSERT INTO daily_referrers(day,source,hits)
    VALUES(CURRENT_DATE, CASE
      WHEN ${source} IN ('Internal','Direct / unknown')
        OR EXISTS(SELECT 1 FROM daily_referrers WHERE day=CURRENT_DATE AND source=${source})
        OR (SELECT count(*) FROM daily_referrers WHERE day=CURRENT_DATE AND source NOT IN ('Internal','Direct / unknown','Other')) < 100
      THEN ${source} ELSE 'Other' END, 1)
    ON CONFLICT(day,source) DO UPDATE SET hits=hits+1
  `,
  ).run();
}

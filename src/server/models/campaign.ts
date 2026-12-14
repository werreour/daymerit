import { sql } from 'drizzle-orm';
import { campaignVisit } from '../../shared/campaign.js';
import { hash } from '../core/crypto.js';
import type { Env } from '../core/types.js';
import { statsOwner } from './usage.js';
import { prepareSql } from './orm/client.js';

export async function visitDigest(env: Env, input: unknown) {
  const parsed = campaignVisit.safeParse(input);
  if (!statsOwner(env) || !parsed.success) {
    return null;
  }
  return hash(`visit:${parsed.data.tag}:${parsed.data.visit}`);
}

export async function countVisit(env: Env, input: unknown) {
  const visit = campaignVisit.safeParse(input);
  if (!visit.success) {
    return;
  }
  const digest = await visitDigest(env, visit.data);
  if (!digest) {
    return;
  }
  const { tag } = visit.data;
  // At most 100 label rows per UTC day. Stay below the daily receipt cleanup capacity.
  await prepareSql(
    env,
    sql`
 INSERT INTO campaign_visits(digest,tag,expires_at)
 SELECT ${digest},${tag},unixepoch()+86400
 WHERE (SELECT coalesce(sum(views),0)<100000 AND (count(*)<100 OR max(tag=${tag})=1)
        FROM daily_campaigns WHERE day=CURRENT_DATE)
 ON CONFLICT(digest) DO NOTHING`,
  ).run();
}

// Only consume a visit after a newly inserted user, in that same transaction.
// Expired, replayed and fabricated references cannot create conversions.
export function signupStatements(env: Env, digest?: string | null) {
  if (!digest || !statsOwner(env)) {
    return [];
  }
  return [
    prepareSql(
      env,
      sql`UPDATE daily_campaigns SET signups=signups+1
 WHERE changes()=1 AND (day,tag)=(SELECT day,tag FROM campaign_visits WHERE digest=${digest} AND converted=0 AND expires_at>unixepoch())`,
    ),
    prepareSql(
      env,
      sql`UPDATE campaign_visits SET converted=1 WHERE digest=${digest} AND changes()=1`,
    ),
  ];
}

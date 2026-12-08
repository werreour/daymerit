import { inArray, lte, sql } from 'drizzle-orm';
import { database } from './db/client.js';
import { requestLimits } from './db/schema.js';
import { hash } from './auth/session.js';
import { fail, timestamp } from './http.js';
import type { Env } from './types.js';
export async function rateLimit(
  env: Env,
  key: string,
  limit: number,
  seconds: number,
): Promise<void> {
  const now = timestamp();
  const db = database(env);
  const row = await db
    .insert(requestLimits)
    .values({ key: await hash(key), count: 1, reset_at: now + seconds })
    .onConflictDoUpdate({
      target: requestLimits.key,
      set: {
        count: sql`CASE WHEN ${requestLimits.reset_at} <= ${now} THEN 1 ELSE ${requestLimits.count} + 1 END`,
        reset_at: sql`CASE WHEN ${requestLimits.reset_at} <= ${now} THEN excluded.reset_at ELSE ${requestLimits.reset_at} END`,
      },
    })
    .returning({ count: requestLimits.count })
    .get();
  if (!row || row.count > limit) fail('Too many requests. Try again later.', 429);
  await db
    .delete(requestLimits)
    .where(
      inArray(
        requestLimits.key,
        db
          .select({ key: requestLimits.key })
          .from(requestLimits)
          .where(lte(requestLimits.reset_at, now))
          .limit(20),
      ),
    )
    .run();
}

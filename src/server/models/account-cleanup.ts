import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import { hash } from '../core/crypto.js';
import { accountQuotaKeys } from '../core/rate-policies.js';
import type { database } from './orm/client.js';
import {
  botThreads,
  botTurns,
  events,
  mailJobs,
  requestLimits,
  scoringWork,
  userDailySummaries,
  userRubrics,
  users,
} from './orm/schema.js';
import { legacyLeaseKey } from './shortcuts.js';

type Db = ReturnType<typeof database>;

// The caller fences each action and handles its distinct credential transfers.
// Keep the claim live until the last statement of this atomic batch.
export async function accountCleanup(db: Db, owner: string, claimed: SQL) {
  const row = await db
    .select({ scope: users.replay_scope })
    .from(users)
    .where(eq(users.id, owner))
    .get();
  const keys = await Promise.all(accountQuotaKeys(row?.scope ?? owner).map((key) => hash(key)));
  return [
    db
      .delete(requestLimits)
      .where(and(inArray(requestLimits.key, [...keys, legacyLeaseKey(owner)]), claimed)),
    db.delete(mailJobs).where(and(eq(mailJobs.user_id, owner), claimed)),
    db
      .update(scoringWork)
      .set({ completed_at: Date.now(), user_id: null, sender_id: null, payload: null })
      .where(and(eq(scoringWork.user_id, owner), isNull(scoringWork.completed_at), claimed)),
    db.delete(botTurns).where(and(eq(botTurns.user_id, owner), claimed)),
    db.delete(botThreads).where(and(eq(botThreads.user_id, owner), claimed)),
    // Event triggers update rollups and revisions, including on deletion.
    db.delete(events).where(and(eq(events.user_id, owner), claimed)),
    db.delete(userDailySummaries).where(and(eq(userDailySummaries.user_id, owner), claimed)),

    db.delete(userRubrics).where(and(eq(userRubrics.user_id, owner), claimed)),

    db.delete(users).where(and(eq(users.id, owner), claimed)),
  ] as const;
}

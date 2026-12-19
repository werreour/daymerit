import { insertWhen } from './orm/insert-when.js';
import { eq, and, exists, or, isNull, notExists, gt, lte, lt, inArray, sql } from 'drizzle-orm';
import { database, prepareSql } from './orm/client.js';
import {
  requestLimits,
  scoringWork as work,
  messengerDeliveries as deliveries,
  linkedAccounts,
  users,
} from './orm/schema.js';
import { messengerFor } from '../core/messenger.js';
import { hash } from '../core/crypto.js';
import { queueGeneration } from '../core/preview.js';
import type { Env } from '../core/types.js';
import { incrementWindow, type D1RateLimitEntry } from './rate-limits.js';

export const SCORING_LIFETIME = 86400;
const RECHECK_MS = 1_200_000;
interface Input {
  deliveryId: string;
  update: { update_id: number | string; message?: unknown };
  senderId: string;
  accountId: string;
}

// Each changes() reads the preceding statement in this D1 transaction. A
// repeated webhook cannot enter the charge path after leaving 'received'.
async function reserveScoring(env: Env, input: Input, policy: D1RateLimitEntry) {
  const db = database(env);
  const { deliveryId: id, senderId, accountId } = input;
  const provider = messengerFor(senderId);
  const now = Date.now();
  const key = await hash(policy.key);
  const received = and(
    eq(deliveries.id, id),
    eq(deliveries.provider, provider),
    eq(deliveries.status, 'received'),
  );
  const owned = exists(
    db
      .select({ one: sql`1` })
      .from(linkedAccounts)
      .innerJoin(users, eq(users.id, linkedAccounts.user_id))
      .where(
        and(
          eq(linkedAccounts.provider, provider),
          eq(linkedAccounts.provider_id, senderId),
          eq(users.id, accountId),
          eq(users.terms_accepted, true),
        ),
      ),
  );
  const charge = db
    .insert(requestLimits)
    .select((qb) =>
      qb
        .select({
          key: sql<string>`${key}`.as('key'),
          count: sql<number>`1`.as('count'),
          reset_at: sql<number>`${now + policy.seconds * 1000}`.as('reset_at'),
        })
        .from(deliveries)
        .where(and(received, owned)),
    )
    .onConflictDoUpdate({
      target: requestLimits.key,
      set: incrementWindow(now),
      setWhere: or(lte(requestLimits.reset_at, now), lt(requestLimits.count, policy.limit))!,
    });
  const reset = db
    .select({ reset: requestLimits.reset_at })
    .from(requestLimits)
    .where(eq(requestLimits.key, key));
  const receipt = db
    .update(deliveries)
    .set({
      status: sql`CASE WHEN changes()=1 THEN 'processing' WHEN ${owned} THEN 'rejected' ELSE 'failed' END`,
      updated_at: now,
      rate_admitted: sql`changes()`,
    })
    .where(received)
    .returning({ status: deliveries.status, reset_at: sql<number>`${reset}`.as('reset_at') });
  const reserve = insertWhen(
    work,
    {
      delivery_id: id,
      provider,
      generation: queueGeneration(env),
      sender_id: senderId,
      user_id: accountId,
      payload: JSON.stringify(input.update),
      created_at: now,
      wake_after: now + RECHECK_MS,
    },
    and(
      eq(deliveries.id, id),
      sql`changes()=1`,
      eq(deliveries.status, 'processing'),
      eq(deliveries.rate_admitted, 1),
    )!,
    deliveries,
  );
  const [, inserted] = await env.DB.batch<{ status: string; reset_at: number }>([
    prepareSql(env, charge),
    prepareSql(env, receipt),
    prepareSql(env, reserve),
  ]);
  const admission = inserted?.results[0];
  if (admission?.status === 'rejected') {
    return Math.max(1, Math.ceil((admission.reset_at - now) / 1000));
  }
  return null;
}

function pending(env: Env, id: string) {
  return and(
    eq(work.delivery_id, id),
    eq(work.generation, queueGeneration(env)),
    isNull(work.completed_at),
  );
}

export async function enqueueScoring(env: Env, input: Input, policy: D1RateLimitEntry) {
  const queue = env.SCORING_QUEUE;
  if (!queue) {
    throw Error('Missing scoring queue');
  }
  const id = input.deliveryId;
  const retryAfter = await reserveScoring(env, input, policy);
  if (retryAfter !== null) {
    return { retryAfter };
  }
  const existing = await database(env)
    .select({ owner: work.user_id })
    .from(work)
    .where(
      and(pending(env, id), eq(work.sender_id, input.senderId), eq(work.user_id, input.accountId)),
    )
    .get();
  if (!existing) {
    return 'inline' as const;
  }
  // Sending again on a webhook retry also closes a crash between binding and send.
  await queue.send({ id, generation: queueGeneration(env) });
}

export async function oldestScoring(env: Env, id: string) {
  // A wake-up always services the account's head, even across providers.
  const db = database(env);
  const owner = db.select({ owner: work.user_id }).from(work).where(pending(env, id));
  const row = await db
    .select({
      delivery_id: work.delivery_id,
      provider: work.provider,
      external_key: deliveries.external_key,
      user_id: work.user_id,
      sender_id: work.sender_id,
      payload: work.payload,
      created_at: work.created_at,
    })
    .from(work)
    .innerJoin(
      deliveries,
      and(eq(deliveries.id, work.delivery_id), eq(deliveries.provider, work.provider)),
    )
    .where(
      and(
        eq(work.user_id, owner),
        eq(work.generation, queueGeneration(env)),
        isNull(work.completed_at),
      ),
    )
    .orderBy(work.sequence)
    .limit(1)
    .get();
  if (!row) {
    return null;
  }
  const { user_id, sender_id, payload } = row;
  if (user_id === null || sender_id === null || payload === null) {
    throw Error('Missing pending work');
  }
  return { ...row, user_id, sender_id, payload };
}

export type PendingScoring = NonNullable<Awaited<ReturnType<typeof oldestScoring>>>;

export async function assertScoringOwner(env: Env, job: PendingScoring) {
  const owned = await database(env)
    .select({ id: work.delivery_id })
    .from(work)
    .innerJoin(
      linkedAccounts,
      and(
        eq(linkedAccounts.user_id, work.user_id),
        eq(linkedAccounts.provider, work.provider),
        eq(linkedAccounts.provider_id, work.sender_id),
      ),
    )
    .innerJoin(users, and(eq(users.id, work.user_id), eq(users.terms_accepted, true)))
    .where(
      and(
        pending(env, job.delivery_id),
        eq(work.user_id, job.user_id),
        eq(work.provider, job.provider),
        eq(work.sender_id, job.sender_id),
      ),
    )
    .get();
  if (!owned) {
    throw Error('Queued account is no longer linked');
  }
}

export async function settleScoring(env: Env, job: PendingScoring) {
  const now = Date.now();
  const db = database(env);
  const active = db
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(
      and(
        eq(deliveries.id, job.delivery_id),
        eq(deliveries.status, 'processing'),
        gt(deliveries.lease_until, now),
      ),
    );
  const result = await db
    .update(work)
    .set({ completed_at: now, payload: null, user_id: null, sender_id: null })
    .where(and(pending(env, job.delivery_id), eq(work.user_id, job.user_id), notExists(active)))
    .run();
  if (result.meta.changes > 0) {
    return true;
  }
  const current = await db
    .select({ id: work.delivery_id })
    .from(work)
    .where(pending(env, job.delivery_id))
    .get();
  return !current;
}

// Queue transport retries and D1 processing attempts are independent.
export async function recoverScoring(env: Env, now = Date.now()) {
  const queue = env.SCORING_QUEUE;
  if (!queue) {
    throw Error('Missing scoring queue');
  }
  const generation = queueGeneration(env);
  const db = database(env);
  const candidates = db
    .select({ sequence: work.sequence })
    .from(work)
    .where(
      and(
        eq(work.generation, generation),
        isNull(work.completed_at),
        lt(work.recoveries, sql`3`),
        lte(work.wake_after, now),
        gt(work.created_at, now - SCORING_LIFETIME * 1000),
      ),
    )
    .orderBy(work.wake_after)
    .limit(25);
  const due = await db
    .update(work)
    .set({ wake_after: now + RECHECK_MS, recoveries: sql`${work.recoveries}+1` })
    .where(inArray(work.sequence, candidates))
    .returning({ id: work.delivery_id });
  for (const { id } of due) {
    try {
      await queue.send({ id, generation });
    } catch {
      console.error('Scoring recovery handoff failed');
    }
  }
}

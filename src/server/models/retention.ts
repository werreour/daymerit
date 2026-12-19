import { and, eq, gt, inArray, isNotNull, isNull, lte, notExists, sql } from 'drizzle-orm';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import {
  botThreads as threads,
  botTurns as turns,
  messengerDeliveries as deliveries,
  requestLimits,
  scoringWork as work,
  shortcutLeases,
} from './orm/schema.js';
import { SCORING_LIFETIME } from './scoring-work.js';
import { HISTORY_LIFETIME, UNUSED_LIFETIME } from './turn-lifetime.js';

type Db = ReturnType<typeof database>;
const BATCH_SIZE = 100;
const MAX_BATCHES = 8;
const one = { one: sql`1` };
const scoringCutoff = (now: number) => now - SCORING_LIFETIME * 1000;

function noLiveDelivery(
  db: Db,
  deliveryId: typeof turns.delivery_id | typeof work.delivery_id,
  now: number,
) {
  return notExists(
    db
      .select(one)
      .from(deliveries)
      .where(
        and(
          eq(deliveries.id, deliveryId),
          eq(deliveries.status, 'processing'),
          gt(deliveries.lease_until, now),
        ),
      ),
  );
}

function unclaimed(db: Db, now: number) {
  const shortcut = eq(turns.channel, 'shortcuts');
  return and(
    notExists(
      db
        .select(one)
        .from(shortcutLeases)
        .where(
          and(
            shortcut,
            eq(shortcutLeases.user_id, turns.user_id),
            gt(shortcutLeases.deadline, now),
          ),
        ),
    ),
    notExists(
      db
        .select(one)
        .from(requestLimits)
        .where(
          and(
            shortcut,
            eq(requestLimits.key, sql`'shortcut-inflight:' || ${turns.user_id}`),
            gt(requestLimits.reset_at, now),
          ),
        ),
    ),
    noLiveDelivery(db, turns.delivery_id, now),
    notExists(
      db
        .select(one)
        .from(work)
        .where(
          and(
            eq(work.delivery_id, turns.delivery_id),
            eq(work.user_id, turns.user_id),
            isNull(work.completed_at),
            gt(work.created_at, scoringCutoff(now)),
          ),
        ),
    ),
  );
}

interface ExpiryKey {
  age: number;
  key: number | string;
}

// Leave room for all mutation guards under D1's 100-parameter limit.
// The cursor advances even across live leases.
const PAGE_LIMIT = 90;

async function pruneTurns(db: Db, now: number, linked: boolean) {
  const age = linked
    ? sql<number>`${turns.completed_at}`
    : sql<number>`coalesce(${turns.completed_at},${turns.created_at})`;
  const cutoff = now - (linked ? HISTORY_LIFETIME : UNUSED_LIFETIME);
  const membership = linked ? isNotNull(turns.thread_id) : isNull(turns.thread_id);
  const tie = sql<number | string>`${linked ? turns.sequence : turns.id}`;
  // SQLite must seek the matching expression index even on deep pages.
  const index = linked ? sql`bot_turns_expiry` : sql`unlinked_age`;
  const source = sql`${turns} INDEXED BY ${index}`;
  const due = lte(age, cutoff);
  const removable = and(membership, due, unclaimed(db, now));
  let cursor: ExpiryKey | undefined;
  for (let pass = 0; pass < MAX_BATCHES; pass++) {
    // Count unlinked rows in the global completion index toward the page
    // limit too, so no page can walk an unbounded run of them.
    const seek = cursor && sql`(${age},${tie})>(${cursor.age},${cursor.key})`;
    const page: ExpiryKey[] = await db
      .select({ age, key: tie })
      .from(source)
      .where(and(linked ? undefined : membership, due, seek))
      .orderBy(age, tie)
      .limit(PAGE_LIMIT);
    if (!page.length) {
      return;
    }
    // Recheck thread membership, cutoff and delivery/lease state at commit.
    await db
      .delete(turns)
      .where(
        and(
          inArray(
            tie,
            page.map((row) => row.key),
          ),
          removable,
        ),
      )
      .run();
    if (page.length < PAGE_LIMIT) {
      return;
    }
    cursor = page.at(-1);
  }
  if (cursor) {
    console.warn('Turn cleanup reached its limit', { linked, overdueMs: cutoff - cursor.age });
  }
}

function failAbandonedDeliveries(db: Db, now: number) {
  // Fixed status literals match the delivery_abandoned partial index.
  // Binding the list makes SQLite scan and sort all deliveries.
  const oldest = db
    .select({ id: deliveries.id })
    .from(deliveries)
    .where(
      and(
        sql`${deliveries.status} IN ('received','processing')`,
        lte(deliveries.updated_at, now - UNUSED_LIFETIME),
      ),
    )
    .orderBy(deliveries.updated_at)
    .limit(BATCH_SIZE);
  const pending = db
    .select(one)
    .from(work)
    .where(and(eq(work.delivery_id, deliveries.id), isNull(work.completed_at)));
  return db
    .update(deliveries)
    .set({ status: 'failed', updated_at: now })
    .where(
      and(inArray(deliveries.id, oldest), lte(deliveries.lease_until, now), notExists(pending)),
    );
}

function retireStaleScoring(db: Db, now: number) {
  const oldest = db
    .select({ sequence: work.sequence })
    .from(work)
    .where(and(isNull(work.completed_at), lte(work.created_at, scoringCutoff(now))))
    .orderBy(work.created_at)
    .limit(BATCH_SIZE);
  return db
    .update(work)
    .set({ completed_at: now, payload: null, user_id: null, sender_id: null })
    .where(and(inArray(work.sequence, oldest), noLiveDelivery(db, work.delivery_id, now)));
}

function deleteCompletedScoring(db: Db, now: number) {
  const oldest = db
    .select({ sequence: work.sequence })
    .from(work)
    .where(lte(work.completed_at, now - UNUSED_LIFETIME))
    .orderBy(work.completed_at)
    .limit(BATCH_SIZE);
  return db.delete(work).where(inArray(work.sequence, oldest));
}

function deleteEmptyThreads(db: Db, now: number) {
  // Keep the predicate identical to the empty_threads partial index.
  const oldest = db
    .select({ id: threads.id })
    .from(threads)
    .where(and(sql`${threads.is_empty}=1`, lte(threads.updated_at, now - UNUSED_LIFETIME)))
    .orderBy(threads.updated_at, threads.id)
    .limit(BATCH_SIZE);
  const remaining = db
    .select(one)
    .from(turns)
    .where(and(eq(turns.thread_id, threads.id), eq(turns.user_id, threads.user_id)));
  return db.delete(threads).where(and(inArray(threads.id, oldest), notExists(remaining)));
}

export async function pruneBotHistory(env: Env, now = Date.now()) {
  const db = database(env);
  // Remove already overdue abandoned turns before failing old deliveries. A
  // failure trigger must not give an abandoned transcript seven more days.
  await pruneTurns(db, now, false);
  await pruneTurns(db, now, true);
  let statements = [
    failAbandonedDeliveries(db, now),
    retireStaleScoring(db, now),
    deleteCompletedScoring(db, now),
    deleteEmptyThreads(db, now),
  ].map((query) => prepareSql(env, query));
  for (let pass = 0; pass < MAX_BATCHES; pass++) {
    const results = await env.DB.batch(statements);
    statements = statements.filter((_, index) => (results[index]?.meta.changes ?? 0) >= BATCH_SIZE);
    if (statements.length === 0) {
      return;
    }
  }
  console.warn('Bot history cleanup reached its limit');
}

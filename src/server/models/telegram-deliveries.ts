import { and, eq, gt, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { timestamp } from '../core/clock.js';
import { database } from './orm/client.js';
import { telegramDeliveries } from './orm/schema.js';

export const MAX_DELIVERY_ATTEMPTS = 3;
const LEASE_SECONDS = 180;

export interface DeliveryLease {
  readonly attempt: number;
  renew(): Promise<void>;
  complete(): Promise<boolean>;
  isSettled(): Promise<boolean>;
  release(terminal: boolean): Promise<boolean>;
}

export type LeaseClaimResult =
  { lease: DeliveryLease; rateAdmitted: boolean } | { outcome: 'settled' | 'busy' };

function activeLeaseGuard(updateId: number, attempt: number, now: number) {
  return and(
    eq(telegramDeliveries.update_id, updateId),
    eq(telegramDeliveries.status, 'processing'),
    eq(telegramDeliveries.attempts, attempt),
    gt(telegramDeliveries.lease_until, now),
  );
}

const RECEIPT_RETENTION_SECONDS = 30 * 24 * 60 * 60;
const PRUNE_BATCH_SIZE = 100;

export async function pruneSettledDeliveries(db: D1Database, now = timestamp()): Promise<void> {
  const orm = database({ DB: db });
  const expired = orm
    .select({ id: telegramDeliveries.update_id })
    .from(telegramDeliveries)
    .where(
      and(
        sql`${telegramDeliveries.status} IN ('done', 'failed')`,
        lt(telegramDeliveries.updated_at, now - RECEIPT_RETENTION_SECONDS),
      ),
    )
    .limit(PRUNE_BATCH_SIZE);
  await orm.delete(telegramDeliveries).where(inArray(telegramDeliveries.update_id, expired)).run();
}

async function tryPruneSettledDeliveries(db: D1Database, changed: boolean): Promise<void> {
  if (!changed || Math.random() >= 0.1) {
    return;
  }
  try {
    await pruneSettledDeliveries(db);
  } catch {
    // Cleanup must never undo a persisted delivery outcome or trigger a retry.
    console.error('Settled Telegram receipt cleanup failed');
  }
}

function createLeaseHandle(db: D1Database, updateId: number, attempt: number): DeliveryLease {
  const orm = database({ DB: db });
  return {
    attempt,
    async renew() {
      const now = timestamp();
      const renewed = await orm
        .update(telegramDeliveries)
        .set({ lease_until: now + LEASE_SECONDS, updated_at: now })
        .where(activeLeaseGuard(updateId, attempt, now))
        .returning({ update_id: telegramDeliveries.update_id })
        .get();
      if (!renewed) {
        throw Error('Telegram delivery lease was lost.');
      }
    },
    async isSettled() {
      const row = await orm
        .select({ status: telegramDeliveries.status })
        .from(telegramDeliveries)
        .where(eq(telegramDeliveries.update_id, updateId))
        .get();
      return row?.status === 'done' || row?.status === 'failed';
    },
    async complete() {
      const now = timestamp();
      const result = await orm
        .update(telegramDeliveries)
        .set({ status: 'done', updated_at: now })
        .where(activeLeaseGuard(updateId, attempt, now))
        .run();
      const changed = result.meta.changes > 0;
      await tryPruneSettledDeliveries(db, changed);
      return changed;
    },
    async release(terminal: boolean) {
      const now = timestamp();
      const result = await orm
        .update(telegramDeliveries)
        .set({
          status: terminal ? 'failed' : 'processing',
          lease_until: 0,
          updated_at: now,
        })
        .where(activeLeaseGuard(updateId, attempt, now))
        .run();
      const changed = result.meta.changes > 0;
      await tryPruneSettledDeliveries(db, changed && terminal);
      return changed;
    },
  };
}

export async function claimDeliveryLease(
  db: D1Database,
  updateId: number,
): Promise<LeaseClaimResult> {
  const orm = database({ DB: db });
  const now = timestamp();
  const reclaimCondition = and(
    eq(telegramDeliveries.status, 'processing'),
    lte(telegramDeliveries.lease_until, now),
    lt(telegramDeliveries.attempts, MAX_DELIVERY_ATTEMPTS),
  )!; // The conjunction always contains three concrete predicates.
  const claimed = await orm
    .insert(telegramDeliveries)
    .values({ update_id: updateId, lease_until: now + LEASE_SECONDS, updated_at: now })
    .onConflictDoUpdate({
      target: telegramDeliveries.update_id,
      set: {
        attempts: sql`${telegramDeliveries.attempts} + 1`,
        lease_until: sql`excluded.lease_until`,
        updated_at: sql`excluded.updated_at`,
      },
      setWhere: reclaimCondition,
    })
    .returning({
      attempts: telegramDeliveries.attempts,
      rateAdmitted: telegramDeliveries.rate_admitted,
    })
    .get();
  if (claimed) {
    return {
      lease: createLeaseHandle(db, updateId, claimed.attempts),
      rateAdmitted: claimed.rateAdmitted > 0,
    };
  }
  const existing = await orm
    .select({
      status: telegramDeliveries.status,
      lease_until: telegramDeliveries.lease_until,
      attempts: telegramDeliveries.attempts,
    })
    .from(telegramDeliveries)
    .where(eq(telegramDeliveries.update_id, updateId))
    .get();
  if (existing && existing.status !== 'processing') {
    return { outcome: 'settled' };
  }
  if (existing && existing.lease_until > now) {
    return { outcome: 'busy' };
  }
  if (existing && existing.attempts >= MAX_DELIVERY_ATTEMPTS) {
    const result = await orm
      .update(telegramDeliveries)
      .set({ status: 'failed', updated_at: now })
      .where(
        and(
          eq(telegramDeliveries.update_id, updateId),
          lte(telegramDeliveries.lease_until, now),
          eq(telegramDeliveries.status, 'processing'),
          gte(telegramDeliveries.attempts, MAX_DELIVERY_ATTEMPTS),
        ),
      )
      .run();
    const changed = result.meta.changes > 0;
    await tryPruneSettledDeliveries(db, changed);
    if (changed) {
      return { outcome: 'settled' };
    }
    const latest = await orm
      .select({ status: telegramDeliveries.status })
      .from(telegramDeliveries)
      .where(eq(telegramDeliveries.update_id, updateId))
      .get();
    const settled = latest?.status === 'done' || latest?.status === 'failed';
    return { outcome: settled ? 'settled' : 'busy' };
  }
  return { outcome: 'busy' };
}

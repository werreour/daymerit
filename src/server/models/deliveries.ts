import type { Env } from '../core/types.js';
import type { Messenger } from '../core/messenger.js';
import { hash } from '../core/crypto.js';
import { and, inArray, eq, gt, gte, lt, lte, sql } from 'drizzle-orm';
import { database } from './orm/client.js';
import { messengerDeliveries } from './orm/schema.js';

// Telegram update IDs are unique per bot. A token rotation leaves the public
// bot ID intact. The test adapter has no numeric bot ID.
export function telegramKey(token: string, update: number) {
  const bot = /^(\d+):/.exec(token)?.[1] ?? '0';
  return `${bot}:${update}`;
}

export async function receiveDelivery(
  env: Pick<Env, 'DB'>,
  provider: Messenger,
  externalKey: string,
) {
  const db = database(env);
  const table = messengerDeliveries;
  const inserted = await db
    .insert(table)
    .values({
      id: `dm_${crypto.randomUUID()}`,
      provider,
      external_key: externalKey,
      updated_at: Date.now(),
    })
    .onConflictDoNothing({ target: [table.provider, table.external_key] })
    .returning({ id: table.id })
    .get();
  if (inserted) {
    return inserted.id;
  }
  // A redelivery never extends retention or resets a lease.
  const existing = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.provider, provider), eq(table.external_key, externalKey)))
    .get();
  if (!existing) {
    throw Error('Missing messenger receipt');
  }
  return existing.id;
}

export async function messengerDeliveryId(
  env: Env,
  provider: 'whatsapp' | 'discord',
  integration: string,
  messageId: string,
) {
  const digest = await hash(`${integration}:${messageId}`);
  return receiveDelivery(env, provider, digest);
}

export const MAX_DELIVERY_ATTEMPTS = 3;
const LEASE_MS = 180_000;

export interface DeliveryLease {
  readonly attempt: number;
  renew(): Promise<void>;
  complete(): Promise<boolean>;
  isSettled(): Promise<boolean>;
  release(terminal: boolean): Promise<boolean>;
}

export type LeaseClaimResult =
  { lease: DeliveryLease; rateAdmitted: boolean } | { outcome: 'settled' | 'busy' };

export function activeLeaseGuard(updateId: string, attempt: number, now: number) {
  return and(
    eq(messengerDeliveries.id, updateId),
    eq(messengerDeliveries.status, 'processing'),
    eq(messengerDeliveries.attempts, attempt),
    gt(messengerDeliveries.lease_until, now),
  );
}

function createLeaseHandle(db: D1Database, updateId: string, attempt: number): DeliveryLease {
  const orm = database({ DB: db });
  return {
    attempt,
    async renew() {
      const now = Date.now();
      const renewed = await orm
        .update(messengerDeliveries)
        .set({ lease_until: now + LEASE_MS, updated_at: now })
        .where(activeLeaseGuard(updateId, attempt, now))
        .returning({ id: messengerDeliveries.id })
        .get();
      if (!renewed) {
        throw Error('Messenger delivery lease was lost.');
      }
    },
    async isSettled() {
      const row = await orm
        .select({ status: messengerDeliveries.status })
        .from(messengerDeliveries)
        .where(eq(messengerDeliveries.id, updateId))
        .get();
      return row?.status === 'done' || row?.status === 'failed' || row?.status === 'rejected';
    },
    async complete() {
      const now = Date.now();
      const result = await orm
        .update(messengerDeliveries)
        .set({ status: 'done', updated_at: now })
        .where(activeLeaseGuard(updateId, attempt, now))
        .run();
      return result.meta.changes > 0;
    },
    async release(terminal: boolean) {
      const now = Date.now();
      const result = await orm
        .update(messengerDeliveries)
        .set({
          status: terminal ? 'failed' : 'processing',
          lease_until: 0,
          updated_at: now,
        })
        .where(activeLeaseGuard(updateId, attempt, now))
        .run();
      return result.meta.changes > 0;
    },
  };
}

export async function claimDeliveryLease(
  db: D1Database,
  updateId: string,
): Promise<LeaseClaimResult> {
  const orm = database({ DB: db });
  const now = Date.now();
  const claimed = await orm
    .update(messengerDeliveries)
    .set({
      status: 'processing',
      attempts: sql`${messengerDeliveries.attempts}+1`,
      lease_until: now + LEASE_MS,
      updated_at: now,
    })
    .where(
      and(
        eq(messengerDeliveries.id, updateId),
        inArray(messengerDeliveries.status, ['received', 'processing']),
        lte(messengerDeliveries.lease_until, now),
        lt(messengerDeliveries.attempts, MAX_DELIVERY_ATTEMPTS),
      ),
    )
    .returning({
      attempts: messengerDeliveries.attempts,
      rateAdmitted: messengerDeliveries.rate_admitted,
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
      status: messengerDeliveries.status,
      lease_until: messengerDeliveries.lease_until,
      attempts: messengerDeliveries.attempts,
    })
    .from(messengerDeliveries)
    .where(eq(messengerDeliveries.id, updateId))
    .get();
  if (existing && existing.status !== 'processing') {
    return { outcome: 'settled' };
  }
  if (existing && existing.lease_until > now) {
    return { outcome: 'busy' };
  }
  if (existing && existing.attempts >= MAX_DELIVERY_ATTEMPTS) {
    const result = await orm
      .update(messengerDeliveries)
      .set({ status: 'failed', updated_at: now })
      .where(
        and(
          eq(messengerDeliveries.id, updateId),
          lte(messengerDeliveries.lease_until, now),
          eq(messengerDeliveries.status, 'processing'),
          gte(messengerDeliveries.attempts, MAX_DELIVERY_ATTEMPTS),
        ),
      )
      .run();
    const changed = result.meta.changes > 0;
    if (changed) {
      return { outcome: 'settled' };
    }
    const latest = await orm
      .select({ status: messengerDeliveries.status })
      .from(messengerDeliveries)
      .where(eq(messengerDeliveries.id, updateId))
      .get();
    const settled =
      latest?.status === 'done' || latest?.status === 'failed' || latest?.status === 'rejected';
    return { outcome: settled ? 'settled' : 'busy' };
  }
  return { outcome: 'busy' };
}

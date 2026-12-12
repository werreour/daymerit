import { and, asc, eq, gt, gte, inArray, lte, notExists, sql } from 'drizzle-orm';
import { timestamp } from '../core/clock.js';
import { hash } from '../core/crypto.js';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import { requestLimits, telegramDeliveries } from './orm/schema.js';

// Worst-case multi-window requests (emailAttach) create up to 4 new keys per request.
// Deleting 100 expired rows on 1-in-10 allowed writes provides an expected cleanup
// capacity of 10 rows/request (2.5x headroom) while avoiding 90% of cleanup queries.
export const RATE_LIMIT_CLEANUP_BATCH = 100;
export const RATE_LIMIT_CLEANUP_PROBABILITY = 0.1;

export interface D1RateLimitEntry {
  key: string;
  limit: number;
  seconds: number;
}

export interface ReserveD1Options {
  now?: number;
  cleanup?: boolean;
}

export type D1ReservationResult = { allowed: true } | { allowed: false; retryAfter: number };

export interface TelegramAdmissionParams {
  updateId: number;
  attempt: number;
  key: string;
  limit: number;
  seconds: number;
  now?: number;
  cleanup?: boolean;
}

export type TelegramAdmissionResult =
  | { status: 'admitted'; charged: boolean }
  | { status: 'rate_limited'; retryAfter: number }
  | { status: 'lease_lost' };

interface LimitRow {
  key: string;
  count: number;
  reset_at: number;
}

type CleanupSampler = () => boolean;

const defaultCleanupSampler: CleanupSampler = () => Math.random() < RATE_LIMIT_CLEANUP_PROBABILITY;
let cleanupSampler: CleanupSampler = defaultCleanupSampler;

export function setRateLimitCleanupSamplerForTest(sampler: CleanupSampler | null): void {
  cleanupSampler = sampler ?? defaultCleanupSampler;
}

function shouldRunCleanup(override?: boolean): boolean {
  return override !== undefined ? override : cleanupSampler();
}

export async function pruneExpiredRateLimits(
  env: Pick<Env, 'DB'>,
  now = timestamp(),
): Promise<void> {
  const db = database(env);
  const expired = db
    .select({ rowid: sql`rowid` })
    .from(requestLimits)
    .where(lte(requestLimits.reset_at, now))
    .orderBy(asc(requestLimits.reset_at))
    .limit(RATE_LIMIT_CLEANUP_BATCH);
  await db
    .delete(requestLimits)
    .where(inArray(sql`rowid`, expired))
    .run();
}

export async function maybePruneRateLimits(
  env: Pick<Env, 'DB'>,
  now: number,
  cleanup?: boolean,
): Promise<void> {
  if (!shouldRunCleanup(cleanup)) {
    return;
  }
  try {
    await pruneExpiredRateLimits(env, now);
  } catch {
    // Cleanup must never fail an already-admitted request or drop a committed delivery.
    console.error('Expired rate-limit cleanup failed');
  }
}

async function computeRetryAfter(
  env: Pick<Env, 'DB'>,
  hashed: readonly { hashedKey: string; limit: number }[],
  now: number,
): Promise<number> {
  const active = await database(env)
    .select({
      key: requestLimits.key,
      count: requestLimits.count,
      reset_at: requestLimits.reset_at,
    })
    .from(requestLimits)
    .where(
      and(
        inArray(
          requestLimits.key,
          hashed.map((entry) => entry.hashedKey),
        ),
        gt(requestLimits.reset_at, now),
      ),
    )
    .all();
  const limitsByKey = new Map(hashed.map((entry) => [entry.hashedKey, entry.limit]));
  let retryAfter = 1;
  for (const row of active) {
    const limit = limitsByKey.get(row.key);
    if (limit !== undefined && row.count >= limit) {
      retryAfter = Math.max(retryAfter, row.reset_at - now);
    }
  }
  return retryAfter;
}

export async function reserveD1Limits(
  env: Pick<Env, 'DB'>,
  entries: readonly D1RateLimitEntry[],
  options: ReserveD1Options = {},
): Promise<D1ReservationResult> {
  if (entries.length === 0) {
    return { allowed: true };
  }
  const now = options.now ?? timestamp();
  const hashed = await Promise.all(
    entries.map(async (entry) => ({
      hashedKey: await hash(entry.key),
      limit: entry.limit,
      seconds: entry.seconds,
    })),
  );
  if (new Set(hashed.map((entry) => entry.hashedKey)).size !== hashed.length) {
    throw new Error('Duplicate rate-limit key in atomic reservation.');
  }
  const valuesSql = sql.join(
    hashed.map((entry) => sql`(${entry.hashedKey}, ${entry.limit}, ${now + entry.seconds})`),
    sql`, `,
  );
  // Materialize both CTEs so SQLite evaluates the pre-write counter snapshot once
  // before upserting any row, preventing partial sibling reservations.
  const reserved = await prepareSql(
    env,
    sql`
      WITH req(key, max_count, next_reset) AS MATERIALIZED (
        VALUES ${valuesSql}
      ),
      blocked AS MATERIALIZED (
        SELECT 1 AS hit
        FROM req r
        JOIN request_limits rl ON rl.key = r.key
        WHERE rl.reset_at > ${now} AND rl.count >= r.max_count
      )
      INSERT INTO request_limits(key, count, reset_at)
      SELECT r.key, 1, r.next_reset
      FROM req r
      WHERE NOT EXISTS (SELECT 1 FROM blocked)
      ON CONFLICT(key) DO UPDATE SET
        count = CASE WHEN request_limits.reset_at <= ${now} THEN 1 ELSE request_limits.count + 1 END,
        reset_at = CASE WHEN request_limits.reset_at <= ${now} THEN excluded.reset_at ELSE request_limits.reset_at END
      RETURNING key, count, reset_at
    `,
  ).all<LimitRow>();
  if (reserved.results.length === hashed.length) {
    await maybePruneRateLimits(env, now, options.cleanup);
    return { allowed: true };
  }
  const retryAfter = await computeRetryAfter(env, hashed, now);
  return { allowed: false, retryAfter };
}

function activeDeliveryLeaseWhere(updateId: number, attempt: number, now: number) {
  return and(
    eq(telegramDeliveries.update_id, updateId),
    eq(telegramDeliveries.status, 'processing'),
    eq(telegramDeliveries.attempts, attempt),
    gt(telegramDeliveries.lease_until, now),
  );
}

function buildTelegramAdmissionBatch(
  env: Pick<Env, 'DB'>,
  params: TelegramAdmissionParams,
  hashedKey: string,
  now: number,
  pendingMarker: number,
) {
  const db = database(env);
  const activeLease = activeDeliveryLeaseWhere(params.updateId, params.attempt, now);
  const underLimit = notExists(
    db
      .select({ one: sql`1` })
      .from(requestLimits)
      .where(
        and(
          eq(requestLimits.key, hashedKey),
          gt(requestLimits.reset_at, now),
          gte(requestLimits.count, params.limit),
        ),
      ),
  );
  return [
    db
      .update(telegramDeliveries)
      .set({ rate_admitted: pendingMarker, updated_at: now })
      .where(and(activeLease, eq(telegramDeliveries.rate_admitted, 0), underLimit))
      .returning({ rate_admitted: telegramDeliveries.rate_admitted }),
    db
      .insert(requestLimits)
      .select((qb) =>
        qb
          .select({
            key: sql<string>`${hashedKey}`.as('key'),
            count: sql<number>`1`.as('count'),
            reset_at: sql<number>`${now + params.seconds}`.as('reset_at'),
          })
          .from(telegramDeliveries)
          .where(and(activeLease, eq(telegramDeliveries.rate_admitted, pendingMarker))),
      )
      .onConflictDoUpdate({
        target: requestLimits.key,
        set: {
          count: sql`CASE WHEN ${requestLimits.reset_at} <= ${now} THEN 1 ELSE ${requestLimits.count} + 1 END`,
          reset_at: sql`CASE WHEN ${requestLimits.reset_at} <= ${now} THEN excluded.reset_at ELSE ${requestLimits.reset_at} END`,
        },
      })
      .returning({
        key: requestLimits.key,
        count: requestLimits.count,
        reset_at: requestLimits.reset_at,
      }),
    db
      .update(telegramDeliveries)
      .set({ rate_admitted: params.attempt })
      .where(and(activeLease, eq(telegramDeliveries.rate_admitted, pendingMarker))),
    db
      .select({
        status: telegramDeliveries.status,
        attempts: telegramDeliveries.attempts,
        rate_admitted: telegramDeliveries.rate_admitted,
        lease_until: telegramDeliveries.lease_until,
        reset_at: requestLimits.reset_at,
      })
      .from(telegramDeliveries)
      .leftJoin(
        requestLimits,
        and(eq(requestLimits.key, hashedKey), gt(requestLimits.reset_at, now)),
      )
      .where(eq(telegramDeliveries.update_id, params.updateId)),
  ] as const;
}

export async function admitTelegramDeliveryRateLimit(
  env: Pick<Env, 'DB'>,
  params: TelegramAdmissionParams,
): Promise<TelegramAdmissionResult> {
  const now = params.now ?? timestamp();
  const hashedKey = await hash(params.key);
  const pendingMarker = -params.attempt;
  // Transition rate_admitted 0 -> -attempt -> +attempt inside one atomic D1 batch
  // so quota is charged at most once per update, stale leases cannot burn quota,
  // and retries after storage failures before admission still enforce quota.
  const results = await database(env).batch(
    buildTelegramAdmissionBatch(env, params, hashedKey, now, pendingMarker),
  );
  const state = results[3][0];
  if (
    !state ||
    state.status !== 'processing' ||
    state.attempts !== params.attempt ||
    state.lease_until <= now
  ) {
    return { status: 'lease_lost' };
  }
  const charged = results[1].length > 0;
  if (state.rate_admitted > 0) {
    if (charged) {
      await maybePruneRateLimits(env, now, params.cleanup);
    }
    return { status: 'admitted', charged };
  }
  const retryAfter = state.reset_at !== null ? Math.max(1, state.reset_at - now) : 1;
  return { status: 'rate_limited', retryAfter };
}

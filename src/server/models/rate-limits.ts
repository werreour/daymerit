import { activeLeaseGuard } from './deliveries.js';
import { and, eq, gt, gte, inArray, notExists, sql } from 'drizzle-orm';
import { hash } from '../core/crypto.js';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import { requestLimits, messengerDeliveries } from './orm/schema.js';

export function incrementWindow(now: number) {
  const expired = sql`${requestLimits.reset_at} <= ${now}`;
  return {
    count: sql`CASE WHEN ${expired} THEN 1 ELSE ${requestLimits.count} + 1 END`,
    reset_at: sql`CASE WHEN ${expired} THEN excluded.reset_at ELSE ${requestLimits.reset_at} END`,
  };
}

export interface D1RateLimitEntry {
  key: string;
  limit: number;
  seconds: number;
}

export interface ReserveD1Options {
  owner?: string;
  now?: number;
}

export type D1ReservationResult = { allowed: true } | { allowed: false; retryAfter: number };

export interface DeliveryAdmissionParams {
  updateId: string;
  attempt: number;
  key: string;
  limit: number;
  seconds: number;
  now?: number;
}

export type DeliveryAdmissionResult =
  | { status: 'admitted'; charged: boolean }
  | { status: 'rate_limited'; retryAfter: number }
  | { status: 'lease_lost' };

interface LimitRow {
  key: string;
  count: number;
  reset_at: number;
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
      retryAfter = Math.max(retryAfter, Math.ceil((row.reset_at - now) / 1000));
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
  const now = options.now ?? Date.now();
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
  const ownerGuard =
    options.owner === undefined
      ? sql.empty()
      : sql`AND EXISTS(SELECT 1 FROM users WHERE id=${options.owner})`;
  const valuesSql = sql.join(
    hashed.map((entry) => sql`(${entry.hashedKey}, ${entry.limit}, ${now + entry.seconds * 1000})`),
    sql`, `,
  );
  // Drizzle SQLite lacks AS MATERIALIZED. Both CTEs must see the same
  // pre-write counts so sibling reservations either all succeed or all fail.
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
      WHERE NOT EXISTS (SELECT 1 FROM blocked) ${ownerGuard}
      ON CONFLICT(key) DO UPDATE SET
        count = CASE WHEN request_limits.reset_at <= ${now} THEN 1 ELSE request_limits.count + 1 END,
        reset_at = CASE WHEN request_limits.reset_at <= ${now} THEN excluded.reset_at ELSE request_limits.reset_at END
      RETURNING key, count, reset_at
    `,
  ).all<LimitRow>();
  if (reserved.results.length === hashed.length) {
    return { allowed: true };
  }
  const retryAfter = await computeRetryAfter(env, hashed, now);
  return { allowed: false, retryAfter };
}

function buildDeliveryAdmissionBatch(
  env: Pick<Env, 'DB'>,
  params: DeliveryAdmissionParams,
  hashedKey: string,
  now: number,
  pendingMarker: number,
) {
  const db = database(env);
  const activeLease = activeLeaseGuard(params.updateId, params.attempt, now);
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
      .update(messengerDeliveries)
      .set({ rate_admitted: pendingMarker, updated_at: now })
      .where(and(activeLease, eq(messengerDeliveries.rate_admitted, 0), underLimit))
      .returning({ rate_admitted: messengerDeliveries.rate_admitted }),
    db
      .insert(requestLimits)
      .select((qb) =>
        qb
          .select({
            key: sql<string>`${hashedKey}`.as('key'),
            count: sql<number>`1`.as('count'),
            reset_at: sql<number>`${now + params.seconds * 1000}`.as('reset_at'),
          })
          .from(messengerDeliveries)
          .where(and(activeLease, eq(messengerDeliveries.rate_admitted, pendingMarker))),
      )
      .onConflictDoUpdate({
        target: requestLimits.key,
        set: incrementWindow(now),
      })
      .returning({
        key: requestLimits.key,
        count: requestLimits.count,
        reset_at: requestLimits.reset_at,
      }),
    db
      .update(messengerDeliveries)
      .set({ rate_admitted: params.attempt })
      .where(and(activeLease, eq(messengerDeliveries.rate_admitted, pendingMarker))),
    db
      .select({
        status: messengerDeliveries.status,
        attempts: messengerDeliveries.attempts,
        rate_admitted: messengerDeliveries.rate_admitted,
        lease_until: messengerDeliveries.lease_until,
        reset_at: requestLimits.reset_at,
      })
      .from(messengerDeliveries)
      .leftJoin(
        requestLimits,
        and(eq(requestLimits.key, hashedKey), gt(requestLimits.reset_at, now)),
      )
      .where(eq(messengerDeliveries.id, params.updateId)),
  ] as const;
}

export async function admitDeliveryRateLimit(
  env: Pick<Env, 'DB'>,
  params: DeliveryAdmissionParams,
): Promise<DeliveryAdmissionResult> {
  const now = params.now ?? Date.now();
  const hashedKey = await hash(params.key);
  const pendingMarker = -params.attempt;
  // Transition rate_admitted 0 -> -attempt -> +attempt inside one atomic D1 batch
  // so quota is charged at most once per update, stale leases cannot burn quota,
  // and retries after storage failures before admission still enforce quota.
  const results = await database(env).batch(
    buildDeliveryAdmissionBatch(env, params, hashedKey, now, pendingMarker),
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
    return { status: 'admitted', charged };
  }
  const retryAfter =
    state.reset_at !== null ? Math.max(1, Math.ceil((state.reset_at - now) / 1000)) : 1;
  return { status: 'rate_limited', retryAfter };
}

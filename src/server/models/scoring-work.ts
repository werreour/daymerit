import { hash } from '../core/crypto.js';
import { timestamp } from '../core/clock.js';
import { queueGeneration } from '../core/preview.js';
import type { Env } from '../core/types.js';
import { maybePruneRateLimits, type D1RateLimitEntry } from './rate-limits.js';
import { telegramAccount } from './users.js';

export const SCORING_LIFETIME = 86400;
const RECHECK_SECONDS = 1200;
interface Input {
  update: { update_id: number };
  senderId: string;
  languageCode: string | undefined;
}

// Reserve an update exactly once, before creating an account or storing user text.
// Bind existing owners in this batch. First-time senders reserve an empty slot
// that webhook retries can resume and the scheduled stale-work sweep can retire.
async function reserveScoring(env: Env, input: Input, policy: D1RateLimitEntry) {
  const { DB } = env;
  const id = input.update.update_id;
  const now = timestamp();
  const key = await hash(policy.key);
  const charge = DB.prepare(
    `
    INSERT INTO request_limits(key,count,reset_at)
    SELECT ?,1,? WHERE NOT EXISTS (SELECT 1 FROM telegram_deliveries WHERE update_id=?)
      AND NOT EXISTS (SELECT 1 FROM scoring_work WHERE update_id=?)
    ON CONFLICT(key) DO UPDATE SET
      count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END,
      reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END
    WHERE reset_at<=? OR count<?
  `,
  ).bind(key, now + policy.seconds, id, id, now, now, now, policy.limit);
  // No processing attempt is spent on admission. The consumer obtains attempt 1.
  const receipt = DB.prepare(
    `
    INSERT INTO telegram_deliveries(update_id,status,attempts,lease_until,updated_at,rate_admitted)
    SELECT ?,CASE WHEN changes()=1 THEN 'processing' ELSE 'failed' END,0,0,?,changes()
    WHERE NOT EXISTS (SELECT 1 FROM scoring_work WHERE update_id=?)
    ON CONFLICT(update_id) DO NOTHING
    RETURNING rate_admitted, (SELECT reset_at FROM request_limits WHERE key=?) AS reset_at
  `,
  ).bind(id, now, id, key);
  const reserve = DB.prepare(
    `
    INSERT INTO scoring_work(update_id,generation,sender_id,user_id,payload,created_at,wake_after)
    SELECT d.update_id,?,?,l.user_id,CASE WHEN l.user_id IS NOT NULL THEN ? END,?,?
    FROM telegram_deliveries d
    LEFT JOIN linked_accounts l ON l.provider='telegram' AND l.provider_id=?
    WHERE d.update_id=? AND changes()=1 AND d.rate_admitted=1
  `,
  ).bind(
    queueGeneration(env),
    input.senderId,
    JSON.stringify(input.update),
    now,
    now + RECHECK_SECONDS,
    input.senderId,
    id,
  );
  const [, inserted] = await DB.batch<{ rate_admitted: number; reset_at: number }>([
    charge,
    receipt,
    reserve,
  ]);
  const admission = inserted?.results[0];
  if (admission?.rate_admitted === 0) {
    return Math.max(1, admission.reset_at - now);
  }
  if (admission) {
    await maybePruneRateLimits(env, now);
  }
  return null;
}

export async function enqueueScoring(env: Env, input: Input, policy: D1RateLimitEntry) {
  const queue = env.SCORING_QUEUE;
  if (!queue) {
    throw Error('Missing scoring queue');
  }
  const id = input.update.update_id;
  const generation = queueGeneration(env);
  const retryAfter = await reserveScoring(env, input, policy);
  if (retryAfter !== null) {
    return { retryAfter };
  }
  const existing = await env.DB.prepare(
    'SELECT user_id FROM scoring_work WHERE update_id=? AND generation=? AND sender_id=? AND completed_at IS NULL',
  )
    .bind(id, generation, input.senderId)
    .first();
  if (!existing) {
    return;
  }
  if (!existing.user_id) {
    const account = await telegramAccount(env, input.senderId, input.languageCode);
    const bound = await env.DB.prepare(
      `
      UPDATE scoring_work SET user_id=?,payload=?
      WHERE update_id=? AND generation=? AND sender_id=? AND completed_at IS NULL
        AND user_id IS NULL AND EXISTS (SELECT 1 FROM linked_accounts
        WHERE provider='telegram' AND provider_id=? AND user_id=?)
      RETURNING sequence`,
    )
      .bind(
        account.id,
        JSON.stringify(input.update),
        id,
        generation,
        input.senderId,
        input.senderId,
        account.id,
      )
      .first();
    if (!bound) {
      const duplicate = await env.DB.prepare(
        'SELECT 1 FROM scoring_work WHERE update_id=? AND generation=? AND (user_id IS NOT NULL OR completed_at IS NOT NULL)',
      )
        .bind(id, generation)
        .first();
      if (!duplicate) {
        throw Error('Scoring account changed during admission');
      }
    }
  }
  // Sending again on a webhook retry also closes a crash between binding and send.
  await queue.send({ id: String(id), generation });
}

export interface PendingScoring {
  update_id: number;
  user_id: string;
  sender_id: string;
  payload: string;
  created_at: number;
}

export async function oldestScoring(env: Env, id: number) {
  // Every wake-up services the oldest pending update for this account. The
  // existing delivery lease serializes concurrent consumers racing for that head.
  return env.DB.prepare(
    `SELECT update_id,user_id,sender_id,payload,created_at FROM scoring_work
 WHERE user_id=(SELECT user_id FROM scoring_work WHERE update_id=? AND generation=? AND completed_at IS NULL)
 AND generation=? AND completed_at IS NULL ORDER BY sequence LIMIT 1`,
  )
    .bind(id, queueGeneration(env), queueGeneration(env))
    .first<PendingScoring>();
}

export async function assertScoringOwner(env: Env, work: PendingScoring) {
  const owned = await env.DB.prepare(
    `SELECT 1 FROM scoring_work w JOIN linked_accounts l
 ON l.user_id=w.user_id AND l.provider='telegram' AND l.provider_id=w.sender_id
 WHERE w.update_id=? AND w.user_id=? AND w.generation=? AND w.completed_at IS NULL`,
  )
    .bind(work.update_id, work.user_id, queueGeneration(env))
    .first();
  if (!owned) {
    throw Error('Queued account is no longer linked');
  }
}

export async function settleScoring(env: Env, work: PendingScoring) {
  const now = timestamp();
  const result = await env.DB.prepare(
    `UPDATE scoring_work SET completed_at=?,payload=NULL,user_id=NULL,sender_id=NULL
 WHERE update_id=? AND user_id=? AND generation=? AND completed_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM telegram_deliveries d WHERE d.update_id=scoring_work.update_id
   AND d.status='processing' AND d.lease_until>?)`,
  )
    .bind(now, work.update_id, work.user_id, queueGeneration(env), now)
    .run();
  return result.meta.changes > 0;
}

// Queue transport retries and D1 processing attempts are independent. An outage
// or a blocked predecessor can exhaust the former before the latter even start.
export async function recoverScoring(env: Env, now = timestamp()) {
  const queue = env.SCORING_QUEUE;
  if (!queue) {
    throw Error('Missing scoring queue');
  }
  const generation = queueGeneration(env);
  const due = await env.DB.prepare(
    `
    UPDATE scoring_work SET wake_after=?,recoveries=recoveries+1
    WHERE sequence IN (
      SELECT sequence FROM scoring_work
      WHERE generation=? AND completed_at IS NULL AND recoveries<3
        AND wake_after<=? AND created_at>?
      ORDER BY wake_after LIMIT 25
    ) RETURNING update_id`,
  )
    .bind(now + RECHECK_SECONDS, generation, now, now - SCORING_LIFETIME)
    .all<{ update_id: number }>();
  for (const work of due.results) {
    try {
      await queue.send({ id: String(work.update_id), generation });
    } catch {
      console.error('Scoring recovery handoff failed');
    }
  }
}

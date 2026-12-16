import { messengerFor } from '../core/messenger.js';
import { and, eq, gt, sql } from 'drizzle-orm';
import { timestamp } from '../core/clock.js';
import type { Env, Session } from '../core/types.js';
import { database } from './orm/client.js';
import { browserSessions, identityApprovals } from './orm/schema.js';

export function insertTelegramProof(env: Env, proof: typeof browserSessions.$inferInsert) {
  return database(env).insert(browserSessions).values(proof).run();
}

export function readTelegramProof(
  env: Env,
  requestHash: string,
  userId: string,
  cookieHash: string,
) {
  return database(env)
    .select({ status: browserSessions.status })
    .from(browserSessions)
    .where(
      and(
        eq(browserSessions.request_hash, requestHash),
        eq(browserSessions.target_user_id, userId),
        sql`${browserSessions.purpose} IN ('reauth','unlink')`,
        sql`json_extract(${browserSessions.metadata},'$.session')=${cookieHash}`,
        gt(browserSessions.pending_until, timestamp()),
      ),
    )
    .get();
}

export async function recordProofDecision(
  env: Env,
  session: Session,
  input: {
    owner: string;
    userId: string;
    cookieHash: string;
    status: 'approved' | 'denied';
  },
) {
  const { owner, userId, cookieHash, status } = input;
  const now = timestamp();
  const proof = env.DB.prepare(
    `UPDATE browser_sessions SET status=?,approved_at=?,user_id=?
    WHERE request_hash=? AND telegram_user_id=? AND status='pending' AND pending_until>?
    AND EXISTS(SELECT 1 FROM linked_accounts WHERE provider=? AND provider_id=? AND user_id=?)
    AND EXISTS(SELECT 1 FROM browser_sessions WHERE cookie_hash=? AND status='approved' AND user_id=? AND expires_at>?)
    RETURNING status`,
  ).bind(
    status,
    status === 'approved' ? now : null,
    owner,
    session.request_hash,
    userId,
    now,
    messengerFor(userId),
    userId,
    owner,
    cookieHash,
    owner,
    now,
  );
  const operations = [proof];
  if (session.purpose === 'reauth' && status === 'approved') {
    operations.push(
      env.DB.prepare(
        `UPDATE browser_sessions SET approved_at=?,auth_method=?,telegram_user_id=?
      WHERE cookie_hash=? AND user_id=? AND changes()=1`,
      ).bind(now, messengerFor(userId), userId, cookieHash, owner),
    );
  }
  const [decision] = await env.DB.batch(operations);

  return Boolean(decision?.results.length);
}

export async function renewPasswordSession(
  env: Env,
  userId: string,
  cookieHash: string,
  digest: string,
  salt: string,
) {
  const now = timestamp();
  const renewed = await env.DB.prepare(
    `UPDATE browser_sessions SET approved_at=?,auth_method='email'
    WHERE cookie_hash=? AND user_id=? AND status='approved' AND expires_at>?
    AND EXISTS (SELECT 1 FROM account_emails WHERE user_id=? AND verified_at IS NOT NULL AND password_hash=? AND salt=?)
    RETURNING approved_at`,
  )
    .bind(now, cookieHash, userId, now, userId, digest, salt)
    .first();
  return Boolean(renewed);
}

export function insertEmailApproval(env: Env, approval: typeof identityApprovals.$inferInsert) {
  return database(env).insert(identityApprovals).values(approval).run();
}

export function reserveApprovalAttempt(
  env: Env,
  identity: {
    challenge: string;
    cookieHash: string;
    userId: string;
    email: string;
    target: string | null;
  },
) {
  const { challenge, cookieHash, userId, email, target } = identity;
  // Reserve one of the five attempts before checking the proof. Only a
  // reserved attempt can reach the compare, including concurrent submissions.
  return env.DB.prepare(
    `UPDATE identity_approvals SET attempts=attempts+1
     WHERE id=? AND cookie_hash=? AND user_id=? AND email=? AND target IS ?
       AND expires_at>? AND attempts<5 RETURNING attempts`,
  )
    .bind(challenge, cookieHash, userId, email, target, timestamp())
    .first<number>('attempts');
}

// A correct proof followed by destination throttling is safe to retry. The
// initial reservation still prevents parallel guesses beyond the attempt cap.
export async function refundApprovedAttempt(env: Env, challenge: string, cookieHash: string) {
  await database(env)
    .update(identityApprovals)
    .set({ attempts: sql`attempts - 1` })
    .where(
      and(
        eq(identityApprovals.id, challenge),
        eq(identityApprovals.cookie_hash, cookieHash),
        gt(identityApprovals.attempts, 0),
      ),
    );
}

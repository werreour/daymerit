import { messengerFor } from '../core/messenger.js';
import { and, eq, exists, gt, inArray, lt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Env, AuthRequest } from '../core/types.js';
import { database } from './orm/client.js';
import {
  authRequests,
  identityApprovals,
  accountEmails,
  linkedAccounts,
  browserSessions,
} from './orm/schema.js';

export const APPROVAL_ATTEMPTS = 5;
export function insertTelegramProof(env: Env, proof: typeof authRequests.$inferInsert) {
  return database(env).insert(authRequests).values(proof).run();
}

export function readTelegramProof(
  env: Env,
  requestHash: string,
  userId: string,
  cookieHash: string,
) {
  return database(env)
    .select({ status: authRequests.status })
    .from(authRequests)
    .where(
      and(
        eq(authRequests.request_hash, requestHash),
        eq(authRequests.target_user_id, userId),
        inArray(authRequests.purpose, ['reauth', 'unlink']),
        eq(authRequests.session_hash, cookieHash),
        gt(authRequests.pending_until, Date.now()),
      ),
    )
    .get();
}

export async function recordProofDecision(
  env: Env,
  session: AuthRequest,
  input: {
    owner: string;
    userId: string;
    cookieHash: string;
    status: 'approved' | 'denied';
  },
) {
  const { owner, userId, cookieHash, status } = input;
  const now = Date.now();
  const db = database(env);
  const channel = messengerFor(userId);
  const ownerLink = db
    .select({ one: sql`1` })
    .from(linkedAccounts)
    .where(
      and(
        eq(linkedAccounts.provider, channel),
        eq(linkedAccounts.provider_id, userId),
        eq(linkedAccounts.user_id, owner),
      ),
    );
  const browser = and(
    eq(browserSessions.cookie_hash, cookieHash),
    eq(browserSessions.user_id, owner),
  );
  const live = db
    .select({ one: sql`1` })
    .from(browserSessions)
    .where(and(browser, gt(browserSessions.expires_at, now)));
  const proof = db
    .update(authRequests)
    .set({ status, approved_at: status === 'approved' ? now : null, user_id: owner })
    .where(
      and(
        eq(authRequests.request_hash, session.request_hash),
        eq(authRequests.session_hash, cookieHash),
        eq(authRequests.sender_id, userId),
        eq(authRequests.status, 'pending'),
        gt(authRequests.pending_until, now),
        exists(ownerLink),
        exists(live),
      ),
    )
    .returning({ status: authRequests.status });
  if (session.purpose !== 'reauth' || status !== 'approved') {
    const decision = await proof.get();
    return Boolean(decision);
  }
  const renew = db
    .update(browserSessions)
    .set({ approved_at: now, auth_method: channel, sender_id: userId })
    .where(and(browser, sql`changes()=1`));
  const [decisions] = await db.batch([proof, renew]);
  return decisions.length > 0;
}

export async function renewPasswordSession(
  env: Env,
  userId: string,
  cookieHash: string,
  digest: string,
  salt: string,
) {
  const now = Date.now();
  const db = database(env);
  const matchingEmail = db
    .select({ one: sql`1` })
    .from(accountEmails)
    .where(
      and(
        eq(accountEmails.user_id, userId),
        isNotNull(accountEmails.verified_at),
        eq(accountEmails.password_hash, digest),
        eq(accountEmails.salt, salt),
      ),
    );
  const renewed = await db
    .update(browserSessions)
    .set({ approved_at: now, auth_method: 'email' })
    .where(
      and(
        eq(browserSessions.cookie_hash, cookieHash),
        eq(browserSessions.user_id, userId),
        gt(browserSessions.expires_at, now),
        exists(matchingEmail),
      ),
    )
    .returning({ approvedAt: browserSessions.approved_at })
    .get();
  return Boolean(renewed);
}

export function insertEmailApproval(env: Env, approval: typeof identityApprovals.$inferInsert) {
  return database(env).insert(identityApprovals).values(approval).run();
}

export function pendingEmailChange(
  env: Env,
  challenge: string,
  userId: string,
  cookieHash: string,
) {
  const a = identityApprovals;
  return database(env)
    .select({ target: a.target, expiresAt: a.expires_at })
    .from(a)
    .innerJoin(
      accountEmails,
      and(eq(accountEmails.user_id, a.user_id), eq(accountEmails.email, a.email)),
    )
    .where(
      and(
        eq(a.id, challenge),
        eq(a.user_id, userId),
        eq(a.cookie_hash, cookieHash),
        isNotNull(a.target),
        isNotNull(accountEmails.verified_at),
        gt(a.expires_at, Date.now()),
        lt(a.attempts, APPROVAL_ATTEMPTS),
      ),
    )
    .get();
}

export async function reserveApprovalAttempt(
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
  const a = identityApprovals;
  const row = await database(env)
    .update(a)
    .set({ attempts: sql`${a.attempts}+1` })
    .where(
      and(
        eq(a.id, challenge),
        eq(a.cookie_hash, cookieHash),
        eq(a.user_id, userId),
        eq(a.email, email),
        target === null ? isNull(a.target) : eq(a.target, target),
        gt(a.expires_at, Date.now()),
        lt(a.attempts, APPROVAL_ATTEMPTS),
      ),
    )
    .returning({ attempts: a.attempts })
    .get();
  return row?.attempts ?? null;
}

// A correct proof followed by destination throttling is safe to retry. The
// initial reservation still prevents parallel guesses beyond the attempt cap.
export async function refundApprovedAttempt(env: Env, challenge: string, cookieHash: string) {
  await database(env)
    .update(identityApprovals)
    .set({ attempts: sql`${identityApprovals.attempts} - 1` })
    .where(
      and(
        eq(identityApprovals.id, challenge),
        eq(identityApprovals.cookie_hash, cookieHash),
        gt(identityApprovals.attempts, 0),
      ),
    );
}

import { type Messenger } from '../core/messenger.js';
import { asUser, userFields } from './orm/user-fields.js';
import { and, eq, exists, gt, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { database } from './orm/client.js';
import {
  accountEmails,
  browserSessions,
  authRequests,
  linkedAccounts,
  users,
} from './orm/schema.js';
import type { Env, Session, User, BrowserState } from '../core/types.js';

export interface ApprovedAccountSession {
  session: Session;
  user: User | null;
  emailVerified: boolean;
  replayScope: string;
}

export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export function sessionSeconds(env: Env) {
  return env.dashboard ? 12 * 60 * 60 : SESSION_SECONDS;
}

// The login_handoff trigger creates a short-lived row with a distinct key.
// Only the polling browser can exchange it for an ordinary browser session.
export function isHandoff(key: string | null) {
  return key?.startsWith('p.') ?? false;
}

export async function claimHandoff(env: Env, key: string, next: string, now: number) {
  const db = database(env);
  const approved = and(
    eq(authRequests.cookie_hash, key),
    eq(authRequests.application, application(env)),
    eq(authRequests.purpose, 'login'),
    eq(authRequests.status, 'approved'),
    gt(authRequests.pending_until, now),
  );
  const [rows] = await db.batch([
    db
      .update(browserSessions)
      .set({ cookie_hash: next, expires_at: now + sessionSeconds(env) * 1000 })
      .where(
        and(
          eq(browserSessions.cookie_hash, key),
          eq(browserSessions.application, application(env)),
          gt(browserSessions.expires_at, now),
          exists(db.select({ id: authRequests.request_hash }).from(authRequests).where(approved)),
        ),
      )
      .returning(),
    // Retain the short-lived decision for idempotent messenger callbacks.
    db
      .update(authRequests)
      .set({ cookie_hash: next })
      .where(and(approved, sql`changes()=1`)),
  ]);
  return rows[0] ?? null;
}

export const PENDING_MS = 10 * 60_000;
type Db = ReturnType<typeof database>;
export function userRequestsWhere(db: Db, userId: string) {
  const ids = db
    .select({ id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(eq(linkedAccounts.user_id, userId));
  return or(
    eq(authRequests.user_id, userId),
    eq(authRequests.target_user_id, userId),
    eq(authRequests.merge_owner, userId),
    and(isNull(authRequests.user_id), inArray(authRequests.sender_id, ids)),
  );
}

function application(env: Env) {
  return env.dashboard ? 'stats' : 'app';
}
function removeCookie(
  env: Env,
  db: Db,
  cookieHash: string,
): [BatchItem<'sqlite'>, BatchItem<'sqlite'>] {
  return [
    db
      .delete(authRequests)
      .where(
        and(
          eq(authRequests.cookie_hash, cookieHash),
          eq(authRequests.application, application(env)),
        ),
      ),
    db
      .delete(browserSessions)
      .where(
        and(
          eq(browserSessions.cookie_hash, cookieHash),
          eq(browserSessions.application, application(env)),
        ),
      ),
  ];
}

export async function createPendingLoginSession(
  env: Env,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    metadata: string;
    channel?: Messenger;
    visit?: string | null | undefined;
  },
  options?: { replaceCookieHash?: string | undefined },
) {
  const db = database(env);
  const deadline = record.now + PENDING_MS;
  const insert = db.insert(authRequests).values({
    application: application(env),
    target_user_id: env.dashboard?.owner ?? null,
    cookie_hash: record.cookieHash,
    request_hash: record.requestHash,
    pending_until: deadline,
    expires_at: deadline,
    created_at: record.now,
    metadata: record.metadata,
    provider: record.channel ?? 'telegram',
    visit_digest: record.visit ?? null,
  });
  if (!options?.replaceCookieHash) {
    await insert.run();
    return;
  }
  await db.batch([insert, ...removeCookie(env, db, options.replaceCookieHash)]);
}

export async function createApprovedSession(
  env: Env,
  record: {
    cookieHash: string;
    now: number;
    approvedAt?: number | undefined;
    userId: string;
    authMethod: string;
  },
  options?: {
    replaceCookieHash?: string | undefined;
    revokeOtherSessionsForUser?: string | undefined;
  },
) {
  const db = database(env);
  const insert = db.insert(browserSessions).values({
    application: application(env),
    cookie_hash: record.cookieHash,
    user_id: record.userId,
    auth_method: record.authMethod,
    created_at: record.now,
    approved_at: record.approvedAt ?? record.now,
    expires_at: record.now + sessionSeconds(env) * 1000,
  });
  const revoke = options?.revokeOtherSessionsForUser;
  const old = options?.replaceCookieHash;
  if (!revoke && !old) {
    await insert.run();
    return;
  }
  const statements: [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]] = [insert];
  if (revoke) {
    statements.push(
      db
        .delete(authRequests)
        .where(
          or(userRequestsWhere(db, revoke), old ? eq(authRequests.cookie_hash, old) : undefined),
        ),
      db
        .delete(browserSessions)
        .where(
          and(
            or(
              eq(browserSessions.user_id, revoke),
              old ? eq(browserSessions.cookie_hash, old) : undefined,
            ),
            ne(browserSessions.cookie_hash, record.cookieHash),
          ),
        ),
    );
  } else if (old) {
    statements.push(...removeCookie(env, db, old));
  }
  await db.batch(statements);
}

export async function deleteSessionByCookieHash(env: Env, cookieHash: string): Promise<void> {
  const db = database(env);
  await db.batch(removeCookie(env, db, cookieHash));
}

export async function deleteAllSessionsForUser(env: Env, userId: string, cookieHash: string) {
  const db = database(env);
  await db.batch([
    db.delete(authRequests).where(userRequestsWhere(db, userId)),
    db
      .delete(browserSessions)
      .where(
        or(
          eq(browserSessions.user_id, userId),
          and(
            eq(browserSessions.cookie_hash, cookieHash),
            eq(browserSessions.application, application(env)),
          ),
        ),
      ),
  ]);
}

export async function findActiveSessionByCookieHash(
  env: Env,
  cookieHash: string,
  now: number,
): Promise<BrowserState | null> {
  const db = database(env);
  const readActive = () =>
    db
      .select()
      .from(browserSessions)
      .where(
        and(
          eq(browserSessions.cookie_hash, cookieHash),
          eq(browserSessions.application, application(env)),
          gt(browserSessions.expires_at, now),
        ),
      )
      .get();
  const active = await readActive();
  if (active) {
    return active;
  }
  const pending = await db
    .select()
    .from(authRequests)
    .where(
      and(
        eq(authRequests.cookie_hash, cookieHash),
        eq(authRequests.application, application(env)),
        eq(authRequests.purpose, 'login'),
        gt(authRequests.expires_at, now),
      ),
    )
    .get();
  // The approval can commit between these two indexed reads. Recheck the
  // signed-in cookie on that edge. A polling result alone grants no access.
  if (pending?.status === 'approved') {
    return (await readActive()) ?? null;
  }
  return pending ? { ...pending, cookie_hash: cookieHash } : null;
}

export async function findApprovedAccountSessionByCookieHash(
  env: Env,
  cookieHash: string,
  now: number,
): Promise<ApprovedAccountSession | null> {
  const row = await database(env)
    .select({
      session: browserSessions,
      user: userFields,
      replayScope: users.replay_scope,
      emailVerifiedAt: accountEmails.verified_at,
    })
    .from(browserSessions)
    .leftJoin(users, eq(users.id, browserSessions.user_id))
    .leftJoin(accountEmails, eq(accountEmails.user_id, users.id))
    .where(
      and(
        eq(browserSessions.cookie_hash, cookieHash),
        eq(browserSessions.application, application(env)),
        or(
          eq(browserSessions.auth_method, 'email'),
          isNull(users.id),
          eq(users.terms_accepted, true),
        ),
        gt(browserSessions.expires_at, now),
      ),
    )
    .get();
  if (!row) {
    return null;
  }
  return {
    session: row.session,
    replayScope: row.replayScope ?? row.session.user_id,
    user: row.user ? asUser(row.user) : null,
    emailVerified: row.emailVerifiedAt !== null,
  };
}

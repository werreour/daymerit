import { messengerFor, type Messenger } from '../core/messenger.js';
import { userFields } from './orm/user-fields.js';
import { and, exists, asc, eq, gt, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { database } from './orm/client.js';
import { accountEmails, browserSessions, linkedAccounts, users } from './orm/schema.js';
import type { Env, Session, User } from '../core/types.js';

export interface ApprovedAccountSession {
  session: Session;
  user: User | null;
  emailVerified: boolean;
}

export const SESSION_SECONDS = 30 * 24 * 60 * 60;
export const PENDING_SECONDS = 10 * 60;
export const SESSION_CLEANUP_BATCH = 100;
export const SESSION_CLEANUP_PROBABILITY = 0.1;

type CleanupSampler = () => boolean;

const defaultCleanupSampler: CleanupSampler = () => Math.random() < SESSION_CLEANUP_PROBABILITY;
let cleanupSampler: CleanupSampler = defaultCleanupSampler;

export function setSessionCleanupSamplerForTest(sampler: CleanupSampler | null): void {
  cleanupSampler = sampler ?? defaultCleanupSampler;
}

function shouldRunCleanup(override?: boolean): boolean {
  return override !== undefined ? override : cleanupSampler();
}

// Synchronous query builders using covering expiry indexes + rowid deletes.
function buildPruneSessionsQuery(
  db: ReturnType<typeof database>,
  condition: SQL | undefined,
  orderColumn: typeof browserSessions.expires_at | typeof browserSessions.pending_until,
) {
  const expired = db
    .select({ rowid: sql`rowid` })
    .from(browserSessions)
    .where(condition)
    .orderBy(asc(orderColumn))
    .limit(SESSION_CLEANUP_BATCH);
  return db.delete(browserSessions).where(inArray(sql`rowid`, expired));
}

export function buildPruneExpiredSessionsQuery(db: ReturnType<typeof database>, now: number) {
  return buildPruneSessionsQuery(
    db,
    lte(browserSessions.expires_at, now),
    browserSessions.expires_at,
  );
}

export function buildPruneExpiredPendingSessionsQuery(
  db: ReturnType<typeof database>,
  now: number,
) {
  return buildPruneSessionsQuery(
    db,
    and(eq(browserSessions.status, 'pending'), lte(browserSessions.pending_until, now)),
    browserSessions.pending_until,
  );
}

export async function pruneExpiredSessions(env: Env, now: number): Promise<void> {
  await buildPruneExpiredSessionsQuery(database(env), now).run();
}

export async function pruneExpiredPendingSessions(env: Env, now: number): Promise<void> {
  await buildPruneExpiredPendingSessionsQuery(database(env), now).run();
}

function buildPendingLoginInsert(
  db: ReturnType<typeof database>,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    metadata: string;
    channel?: Messenger;
  },
) {
  return db.insert(browserSessions).values({
    cookie_hash: record.cookieHash,
    request_hash: record.requestHash,
    pending_until: record.now + PENDING_SECONDS,
    expires_at: record.now + SESSION_SECONDS,
    created_at: record.now,
    metadata: record.metadata,
    auth_method: record.channel ?? 'telegram',
  });
}

function buildApprovedSessionInsert(
  db: ReturnType<typeof database>,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    approvedAt?: number | undefined;
    userId: string;
    authMethod: string;
  },
) {
  return db.insert(browserSessions).values({
    cookie_hash: record.cookieHash,
    request_hash: record.requestHash,
    status: 'approved',
    pending_until: record.now,
    expires_at: record.now + SESSION_SECONDS,
    created_at: record.now,
    approved_at: record.approvedAt ?? record.now,
    metadata: '{}',
    user_id: record.userId,
    auth_method: record.authMethod,
  });
}

export function userBrowserSessionsWhere(
  db: ReturnType<typeof database>,
  userId: string,
  cookieHash?: string,
): SQL {
  const linkedTelegramIds = db
    .select({ provider_id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(eq(linkedAccounts.user_id, userId));
  const branches: SQL[] = [
    eq(browserSessions.user_id, userId),
    eq(browserSessions.target_user_id, userId),
    and(
      isNull(browserSessions.user_id),
      inArray(browserSessions.telegram_user_id, linkedTelegramIds),
    )!,
  ];
  if (cookieHash) {
    branches.unshift(eq(browserSessions.cookie_hash, cookieHash));
  }
  return or(...branches)!;
}

type SessionInsertQuery = ReturnType<typeof buildPendingLoginInsert>;

async function runSessionCreateBatch(
  db: ReturnType<typeof database>,
  insertQuery: SessionInsertQuery,
  now: number,
  options?: {
    replaceCookieHash?: string | undefined;
    revokeOtherSessionsForUser?: string | undefined;
    keepCookieHash?: string | undefined;
    cleanup?: boolean | undefined;
  },
): Promise<void> {
  const statements: [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]] = [insertQuery];
  if (options?.revokeOtherSessionsForUser && options.keepCookieHash) {
    statements.push(
      db
        .delete(browserSessions)
        .where(
          and(
            ne(browserSessions.cookie_hash, options.keepCookieHash),
            userBrowserSessionsWhere(
              db,
              options.revokeOtherSessionsForUser,
              options.replaceCookieHash,
            ),
          ),
        ),
    );
  } else if (options?.replaceCookieHash) {
    statements.push(
      db.delete(browserSessions).where(eq(browserSessions.cookie_hash, options.replaceCookieHash)),
    );
  }
  if (shouldRunCleanup(options?.cleanup)) {
    statements.push(
      buildPruneExpiredSessionsQuery(db, now),
      buildPruneExpiredPendingSessionsQuery(db, now),
    );
  }
  if (statements.length === 1) {
    await insertQuery.run();
    return;
  }
  await db.batch(statements);
}

export async function createPendingLoginSession(
  env: Env,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    metadata: string;
    channel?: Messenger;
  },
  options?: { replaceCookieHash?: string | undefined; cleanup?: boolean | undefined },
): Promise<void> {
  const db = database(env);
  await runSessionCreateBatch(db, buildPendingLoginInsert(db, record), record.now, options);
}

export async function createApprovedSession(
  env: Env,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    approvedAt?: number | undefined;
    userId: string;
    authMethod: string;
  },
  options?: {
    replaceCookieHash?: string | undefined;
    revokeOtherSessionsForUser?: string | undefined;
    cleanup?: boolean | undefined;
  },
): Promise<void> {
  const db = database(env);
  await runSessionCreateBatch(db, buildApprovedSessionInsert(db, record), record.now, {
    ...options,
    keepCookieHash: record.cookieHash,
  });
}

export async function insertPendingLoginSession(
  env: Env,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    metadata: string;
    channel?: Messenger;
  },
): Promise<void> {
  await buildPendingLoginInsert(database(env), record).run();
}

export async function insertPendingLinkSession(
  env: Env,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    metadata: string;
    targetUserId: string;
    channel?: Messenger;
  },
): Promise<void> {
  await database(env)
    .insert(browserSessions)
    .values({
      cookie_hash: record.cookieHash,
      request_hash: record.requestHash,
      pending_until: record.now + PENDING_SECONDS,
      expires_at: record.now + PENDING_SECONDS,
      created_at: record.now,
      metadata: record.metadata,
      auth_method: record.channel ?? 'telegram',
      purpose: 'link',
      target_user_id: record.targetUserId,
    })
    .run();
}

export async function insertApprovedSession(
  env: Env,
  record: {
    cookieHash: string;
    requestHash: string;
    now: number;
    userId: string;
    authMethod: string;
  },
): Promise<void> {
  await buildApprovedSessionInsert(database(env), record).run();
}

export async function deleteSessionByCookieHash(env: Env, cookieHash: string): Promise<void> {
  await database(env)
    .delete(browserSessions)
    .where(eq(browserSessions.cookie_hash, cookieHash))
    .run();
}

export async function deleteAllSessionsForUser(
  env: Env,
  userId: string,
  cookieHash: string,
): Promise<void> {
  const db = database(env);
  await db
    .delete(browserSessions)
    .where(userBrowserSessionsWhere(db, userId, cookieHash))
    .run();
}

export async function findSessionByRequestHash(
  env: Env,
  requestHash: string,
): Promise<Session | null> {
  const session = await database(env)
    .select()
    .from(browserSessions)
    .where(eq(browserSessions.request_hash, requestHash))
    .get();
  return session ?? null;
}

export async function findLinkSessionStatus(
  env: Env,
  requestHash: string,
  userId: string,
  channel: Messenger = 'telegram',
): Promise<{
  status: string;
  pending_until: number;
  choice: string | null;
  calendarConflict: number | null;
} | null> {
  const session = await database(env)
    .select({
      status: browserSessions.status,
      choice: sql<string | null>`json_extract(metadata,'$.choice')`,
      calendarConflict: sql<number | null>`json_extract(metadata,'$.calendarConflict')`,
      pending_until: browserSessions.pending_until,
    })
    .from(browserSessions)
    .where(
      and(
        eq(browserSessions.request_hash, requestHash),
        eq(browserSessions.purpose, 'link'),
        eq(browserSessions.auth_method, channel),
        or(eq(browserSessions.target_user_id, userId), eq(browserSessions.user_id, userId)),
      ),
    )
    .get();
  return session ?? null;
}

export async function claimPendingSessionForTelegram(
  env: Env,
  requestHash: string,
  telegramUserId: string,
): Promise<void> {
  await database(env)
    .update(browserSessions)
    .set({ telegram_user_id: telegramUserId })
    .where(
      and(
        eq(browserSessions.request_hash, requestHash),
        eq(browserSessions.auth_method, messengerFor(telegramUserId)),
        eq(browserSessions.status, 'pending'),
        or(
          isNull(browserSessions.telegram_user_id),
          eq(browserSessions.telegram_user_id, telegramUserId),
        ),
      ),
    )
    .run();
}

export function hasTelegramRegistration(
  db: ReturnType<typeof database>,
  sender: string,
  accountId: string,
  accepted: boolean,
) {
  return exists(
    db
      .select({ one: sql`1` })
      .from(linkedAccounts)
      .innerJoin(users, eq(users.id, linkedAccounts.user_id))
      .where(
        and(
          eq(linkedAccounts.provider, messengerFor(sender)),
          eq(linkedAccounts.provider_id, sender),
          eq(users.id, accountId),
          eq(users.terms_accepted, accepted),
        ),
      ),
  );
}

export function pendingAgreement(cookieHash: string, sender: string) {
  return and(
    eq(browserSessions.cookie_hash, cookieHash),
    eq(browserSessions.purpose, 'login'),
    eq(browserSessions.auth_method, messengerFor(sender)),
    eq(browserSessions.telegram_user_id, sender),
    eq(browserSessions.status, 'pending'),
    sql`${browserSessions.approved_at} IS NOT NULL`,
    gt(browserSessions.pending_until, sql`unixepoch()`),
    gt(browserSessions.expires_at, sql`unixepoch()`),
  );
}

export async function cancelTelegramRegistration(env: Env, session: Session) {
  if (session.telegram_user_id) {
    await database(env)
      .delete(browserSessions)
      .where(pendingAgreement(session.cookie_hash, session.telegram_user_id))
      .run();
  }
}

export async function recordLoginDecision(
  env: Env,
  record: {
    requestHash: string;
    telegramUserId: string;
    status: 'approved' | 'denied' | 'pending';
    approvedAt: number | null;
    expiresAt: number;
    userId: string | null;
    now: number;
  },
): Promise<void> {
  const db = database(env);
  await db
    .update(browserSessions)
    .set({
      status: record.status,
      metadata:
        record.status === 'pending'
          ? browserSessions.metadata
          : sql`json_remove(metadata,'$.visit')`,
      approved_at: record.approvedAt,
      expires_at: record.expiresAt,
      user_id: record.userId,
    })
    .where(
      and(
        eq(browserSessions.request_hash, record.requestHash),
        eq(browserSessions.auth_method, messengerFor(record.telegramUserId)),
        eq(browserSessions.telegram_user_id, record.telegramUserId),
        eq(browserSessions.status, 'pending'),
        gt(browserSessions.pending_until, record.now),
        isNull(browserSessions.approved_at),
        record.userId
          ? hasTelegramRegistration(
              db,
              record.telegramUserId,
              record.userId,
              record.status === 'approved',
            )
          : undefined,
      ),
    )
    .run();
}

export async function findActiveSessionByCookieHash(
  env: Env,
  cookieHash: string,
  now: number,
): Promise<Session | null> {
  const session = await database(env)
    .select()
    .from(browserSessions)
    .where(and(eq(browserSessions.cookie_hash, cookieHash), gt(browserSessions.expires_at, now)))
    .get();
  return session ?? null;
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
      emailVerifiedAt: accountEmails.verified_at,
    })
    .from(browserSessions)
    .leftJoin(users, eq(users.id, browserSessions.user_id))
    .leftJoin(accountEmails, eq(accountEmails.user_id, users.id))
    .where(
      and(
        eq(browserSessions.cookie_hash, cookieHash),
        eq(browserSessions.status, 'approved'),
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
    user: row.user,
    emailVerified: row.emailVerifiedAt !== null,
  };
}

export async function denyDiscordRequest(env: Env, requestHash: string, conflict = false) {
  await database(env)
    .update(browserSessions)
    // The callback closes before the initiating browser can read the failure.
    .set({
      status: 'denied',
      ...(conflict ? { metadata: sql`json_set(metadata,'$.calendarConflict',1)` } : {}),
    })
    .where(
      and(
        eq(browserSessions.request_hash, requestHash),
        eq(browserSessions.auth_method, 'discord'),
        eq(browserSessions.status, 'pending'),
        isNull(browserSessions.approved_at),
      ),
    )
    .run();
}

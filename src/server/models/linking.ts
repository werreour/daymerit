import {
  and,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { unionAll } from 'drizzle-orm/sqlite-core';
import { database } from './orm/client.js';
import {
  accountEmails,
  botThreads,
  botTurns,
  browserSessions,
  emailChallenges,
  events,
  linkedAccounts,
  oauthCodes,
  oauthGrants,
  userRevisions,
  userRubrics,
  users,
  userTargets,
} from './orm/schema.js';
import { timestamp } from '../core/clock.js';
import type { Env } from '../core/types.js';

function approvedLinkWhere(requestHash: string, telegramId: string, userId: string) {
  return and(
    eq(browserSessions.request_hash, requestHash),
    eq(browserSessions.purpose, 'link'),
    eq(browserSessions.telegram_user_id, telegramId),
    eq(browserSessions.status, 'approved'),
    eq(browserSessions.user_id, userId),
  );
}

function approvedAdoptionGuard(
  db: ReturnType<typeof database>,
  requestHash: string,
  telegramId: string,
  telegramOwnerId: string,
  emptyTargetUserId: string,
): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(browserSessions)
      .where(
        and(
          approvedLinkWhere(requestHash, telegramId, telegramOwnerId),
          eq(browserSessions.target_user_id, emptyTargetUserId),
        ),
      ),
  );
}

function noConflictingTelegramLink(
  db: ReturnType<typeof database>,
  telegramId: string,
  userId: string,
): SQL {
  return notExists(
    db
      .select({ one: sql`1` })
      .from(linkedAccounts)
      .where(
        and(
          eq(linkedAccounts.provider, 'telegram'),
          or(
            and(eq(linkedAccounts.provider_id, telegramId), ne(linkedAccounts.user_id, userId)),
            and(eq(linkedAccounts.user_id, userId), ne(linkedAccounts.provider_id, telegramId)),
          ),
        ),
      ),
  );
}

// Must stay synchronous: Drizzle builders are thenables and must not be awaited before db.batch().
function insertTelegramLinkQuery(
  db: ReturnType<typeof database>,
  requestHash: string,
  telegramId: string,
  userId: string,
) {
  return db
    .insert(linkedAccounts)
    .select((qb) =>
      qb
        .select({
          provider: sql<string>`'telegram'`.as('provider'),
          provider_id: sql<string>`${telegramId}`.as('provider_id'),
          user_id: sql<string>`${userId}`.as('user_id'),
        })
        .from(browserSessions)
        .where(approvedLinkWhere(requestHash, telegramId, userId)),
    )
    .onConflictDoNothing({ target: [linkedAccounts.provider, linkedAccounts.provider_id] });
}

export async function hasAccountEmail(env: Env, userId: string): Promise<boolean> {
  const row = await database(env)
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, userId))
    .get();
  return Boolean(row);
}

export async function isEmailTaken(env: Env, email: string): Promise<boolean> {
  const row = await database(env)
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(eq(accountEmails.email, email))
    .get();
  return Boolean(row);
}

export async function hasVerifiedEmail(env: Env, userId: string): Promise<boolean> {
  const row = await database(env)
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(and(eq(accountEmails.user_id, userId), isNotNull(accountEmails.verified_at)))
    .get();
  return Boolean(row);
}

export async function deleteTelegramLink(env: Env, userId: string): Promise<boolean> {
  const db = database(env);
  const verifiedEmailGuard = exists(
    db
      .select({ one: sql`1` })
      .from(accountEmails)
      .where(and(eq(accountEmails.user_id, userId), isNotNull(accountEmails.verified_at))),
  );
  const linkedTelegramIds = db
    .select({ provider_id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.user_id, userId)));
  const [, , verifiedRows] = await db.batch([
    db
      .delete(browserSessions)
      .where(
        and(
          verifiedEmailGuard,
          eq(browserSessions.auth_method, 'telegram'),
          or(
            eq(browserSessions.user_id, userId),
            and(
              isNull(browserSessions.user_id),
              inArray(browserSessions.telegram_user_id, linkedTelegramIds),
            ),
            and(isNull(browserSessions.user_id), eq(browserSessions.telegram_user_id, userId)),
          ),
        ),
      ),
    db
      .delete(linkedAccounts)
      .where(
        and(
          verifiedEmailGuard,
          eq(linkedAccounts.provider, 'telegram'),
          eq(linkedAccounts.user_id, userId),
        ),
      ),
    db
      .select({ user_id: accountEmails.user_id })
      .from(accountEmails)
      .where(and(eq(accountEmails.user_id, userId), isNotNull(accountEmails.verified_at)))
      .limit(1),
  ]);
  return verifiedRows.length > 0;
}

export async function deleteAccountEmail(
  env: Env,
  userId: string,
  currentSessionCookieHash: string,
): Promise<boolean> {
  const db = database(env);
  const linkedTelegramGuard = exists(
    db
      .select({ one: sql`1` })
      .from(linkedAccounts)
      .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.user_id, userId))),
  );
  const userEmails = db
    .select({ email: accountEmails.email })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, userId));
  const [, , , , telegramRows] = await db.batch([
    db
      .delete(emailChallenges)
      .where(
        and(
          linkedTelegramGuard,
          or(eq(emailChallenges.user_id, userId), inArray(emailChallenges.email, userEmails)),
        ),
      ),
    db.delete(accountEmails).where(and(linkedTelegramGuard, eq(accountEmails.user_id, userId))),
    db
      .delete(browserSessions)
      .where(
        and(
          linkedTelegramGuard,
          eq(browserSessions.user_id, userId),
          eq(browserSessions.auth_method, 'email'),
          ne(browserSessions.cookie_hash, currentSessionCookieHash),
        ),
      ),
    db
      .update(browserSessions)
      .set({ auth_method: 'telegram' })
      .where(
        and(
          linkedTelegramGuard,
          eq(browserSessions.cookie_hash, currentSessionCookieHash),
          eq(browserSessions.user_id, userId),
          eq(browserSessions.auth_method, 'email'),
        ),
      ),
    db
      .select({ provider_id: linkedAccounts.provider_id })
      .from(linkedAccounts)
      .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.user_id, userId)))
      .limit(1),
  ]);
  return telegramRows.length > 0;
}

export async function findTelegramIdForUser(env: Env, userId: string): Promise<string | null> {
  const row = await database(env)
    .select({ provider_id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.user_id, userId)))
    .get();
  return row?.provider_id ?? null;
}

export async function findUserIdForTelegram(env: Env, telegramId: string): Promise<string | null> {
  const row = await database(env)
    .select({ user_id: linkedAccounts.user_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.provider_id, telegramId)))
    .get();
  return row?.user_id ?? null;
}

export async function canAdoptEmptyAccount(
  env: Env,
  emptyUserId: string,
  telegramOwnerId: string,
): Promise<boolean> {
  const db = database(env);
  const [userEvents, userTurns, userThreads, activeGrants, customSettings, ownerEmails] =
    await db.batch([
      db.select({ id: events.id }).from(events).where(eq(events.user_id, emptyUserId)).limit(1),
      db
        .select({ id: botTurns.id })
        .from(botTurns)
        .where(eq(botTurns.user_id, emptyUserId))
        .limit(1),
      db
        .select({ id: botThreads.id })
        .from(botThreads)
        .where(eq(botThreads.user_id, emptyUserId))
        .limit(1),
      db
        .select({ id: oauthGrants.id })
        .from(oauthGrants)
        .where(and(eq(oauthGrants.user_id, emptyUserId), eq(oauthGrants.revoked, 0)))
        .limit(1),
      unionAll(
        db
          .select({ user_id: userRubrics.user_id })
          .from(userRubrics)
          .where(and(eq(userRubrics.user_id, emptyUserId), gt(userRubrics.version, 1))),
        db
          .select({ user_id: userTargets.user_id })
          .from(userTargets)
          .where(eq(userTargets.user_id, emptyUserId)),
      ),
      db
        .select({ user_id: accountEmails.user_id })
        .from(accountEmails)
        .where(eq(accountEmails.user_id, telegramOwnerId))
        .limit(1),
    ]);
  if (
    userEvents.length > 0 ||
    userTurns.length > 0 ||
    userThreads.length > 0 ||
    activeGrants.length > 0 ||
    customSettings.length > 0
  ) {
    return false;
  }
  return ownerEmails.length === 0;
}

export async function approveDirectTelegramLink(
  env: Env,
  requestHash: string,
  targetUserId: string,
  telegramId: string,
): Promise<void> {
  const db = database(env);
  const now = timestamp();
  const noConflict = noConflictingTelegramLink(db, telegramId, targetUserId);
  await db.batch([
    db
      .update(browserSessions)
      .set({ status: 'approved', approved_at: now, user_id: targetUserId })
      .where(
        and(
          eq(browserSessions.request_hash, requestHash),
          eq(browserSessions.purpose, 'link'),
          eq(browserSessions.target_user_id, targetUserId),
          eq(browserSessions.telegram_user_id, telegramId),
          eq(browserSessions.status, 'pending'),
          gt(browserSessions.pending_until, now),
          noConflict,
        ),
      ),
    insertTelegramLinkQuery(db, requestHash, telegramId, targetUserId),
  ]);
}

function emptyTargetAccountGuards(db: ReturnType<typeof database>, telegramOwnerId: string) {
  return and(
    ne(browserSessions.target_user_id, telegramOwnerId),
    notExists(
      db
        .select({ one: sql`1` })
        .from(linkedAccounts)
        .where(
          and(
            eq(linkedAccounts.provider, 'telegram'),
            eq(linkedAccounts.user_id, browserSessions.target_user_id),
          ),
        ),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(accountEmails)
        .where(eq(accountEmails.user_id, telegramOwnerId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(events)
        .where(eq(events.user_id, browserSessions.target_user_id)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(botTurns)
        .where(eq(botTurns.user_id, browserSessions.target_user_id)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(botThreads)
        .where(eq(botThreads.user_id, browserSessions.target_user_id)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(oauthGrants)
        .where(
          and(eq(oauthGrants.user_id, browserSessions.target_user_id), eq(oauthGrants.revoked, 0)),
        ),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(userRubrics)
        .where(
          and(eq(userRubrics.user_id, browserSessions.target_user_id), gt(userRubrics.version, 1)),
        ),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(userTargets)
        .where(eq(userTargets.user_id, browserSessions.target_user_id)),
    ),
  );
}

// Guard orphan removal so populated accounts and historical grant/token references are never dropped.
function orphanAccountRemovableGuard(
  db: ReturnType<typeof database>,
  emptyTargetUserId: string,
  telegramOwnerId: string,
  approved: SQL,
) {
  return and(
    approved,
    sql`${emptyTargetUserId} != ${telegramOwnerId}`,
    notExists(
      db
        .select({ one: sql`1` })
        .from(accountEmails)
        .where(eq(accountEmails.user_id, emptyTargetUserId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(linkedAccounts)
        .where(eq(linkedAccounts.user_id, emptyTargetUserId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(browserSessions)
        .where(eq(browserSessions.user_id, emptyTargetUserId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(events)
        .where(eq(events.user_id, emptyTargetUserId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(botTurns)
        .where(eq(botTurns.user_id, emptyTargetUserId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(botThreads)
        .where(eq(botThreads.user_id, emptyTargetUserId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(oauthGrants)
        .where(eq(oauthGrants.user_id, emptyTargetUserId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(userTargets)
        .where(eq(userTargets.user_id, emptyTargetUserId)),
    ),
    sql`NOT EXISTS (SELECT 1 FROM mcp_tokens WHERE user_id = ${emptyTargetUserId})`,
  );
}

// Synchronous helper: returns un-awaited Drizzle builders for a single atomic db.batch().
function buildAdoptionCleanupQueries(
  db: ReturnType<typeof database>,
  requestHash: string,
  emptyTargetUserId: string,
  telegramOwnerId: string,
  now: number,
  approved: SQL,
) {
  const removable = orphanAccountRemovableGuard(db, emptyTargetUserId, telegramOwnerId, approved);
  const noRubric = notExists(
    db
      .select({ one: sql`1` })
      .from(userRubrics)
      .where(eq(userRubrics.user_id, emptyTargetUserId)),
  );
  const noRevision = notExists(
    db
      .select({ one: sql`1` })
      .from(userRevisions)
      .where(eq(userRevisions.user_id, emptyTargetUserId)),
  );
  return [
    db
      .update(oauthCodes)
      .set({ used: 1 })
      .where(and(eq(oauthCodes.user_id, emptyTargetUserId), eq(oauthCodes.used, 0), approved)),
    db
      .update(emailChallenges)
      .set({ used_at: now })
      .where(
        and(
          eq(emailChallenges.user_id, emptyTargetUserId),
          isNull(emailChallenges.used_at),
          approved,
        ),
      ),
    db
      .delete(browserSessions)
      .where(
        and(
          eq(browserSessions.target_user_id, emptyTargetUserId),
          eq(browserSessions.purpose, 'link'),
          eq(browserSessions.status, 'pending'),
          ne(browserSessions.request_hash, requestHash),
          approved,
        ),
      ),
    db
      .delete(userRubrics)
      .where(
        and(eq(userRubrics.user_id, emptyTargetUserId), lte(userRubrics.version, 1), removable),
      ),
    db
      .delete(userRevisions)
      .where(and(eq(userRevisions.user_id, emptyTargetUserId), noRubric, removable)),
    db.delete(users).where(and(eq(users.id, emptyTargetUserId), noRubric, noRevision, removable)),
  ] as const;
}

export async function approveEmptyAccountAdoption(
  env: Env,
  requestHash: string,
  emptyTargetUserId: string,
  telegramOwnerId: string,
  telegramId: string,
): Promise<void> {
  if (emptyTargetUserId === telegramOwnerId) {
    return;
  }
  const db = database(env);
  const now = timestamp();
  const noConflict = noConflictingTelegramLink(db, telegramId, telegramOwnerId);
  const approved = approvedAdoptionGuard(
    db,
    requestHash,
    telegramId,
    telegramOwnerId,
    emptyTargetUserId,
  );
  const cleanup = buildAdoptionCleanupQueries(
    db,
    requestHash,
    emptyTargetUserId,
    telegramOwnerId,
    now,
    approved,
  );
  await db.batch([
    db
      .update(browserSessions)
      .set({ status: 'approved', approved_at: now, user_id: telegramOwnerId })
      .where(
        and(
          eq(browserSessions.request_hash, requestHash),
          eq(browserSessions.purpose, 'link'),
          eq(browserSessions.target_user_id, emptyTargetUserId),
          eq(browserSessions.telegram_user_id, telegramId),
          eq(browserSessions.status, 'pending'),
          gt(browserSessions.pending_until, now),
          emptyTargetAccountGuards(db, telegramOwnerId),
          noConflict,
        ),
      ),
    db
      .update(accountEmails)
      .set({ user_id: telegramOwnerId })
      .where(and(eq(accountEmails.user_id, emptyTargetUserId), approved)),
    db
      .update(browserSessions)
      .set({ user_id: telegramOwnerId })
      .where(and(eq(browserSessions.user_id, emptyTargetUserId), approved)),
    insertTelegramLinkQuery(db, requestHash, telegramId, telegramOwnerId),
    ...cleanup,
  ]);
}

export async function isTelegramLinkApproved(
  env: Env,
  telegramId: string,
  requestHash: string,
  canonicalUserId: string,
): Promise<boolean> {
  const row = await database(env)
    .select({ user_id: browserSessions.user_id })
    .from(browserSessions)
    .innerJoin(
      linkedAccounts,
      and(
        eq(linkedAccounts.provider, 'telegram'),
        eq(linkedAccounts.provider_id, telegramId),
        eq(linkedAccounts.user_id, browserSessions.user_id),
      ),
    )
    .where(
      and(
        eq(browserSessions.request_hash, requestHash),
        eq(browserSessions.purpose, 'link'),
        eq(browserSessions.telegram_user_id, telegramId),
        eq(browserSessions.status, 'approved'),
        eq(browserSessions.user_id, canonicalUserId),
      ),
    )
    .get();
  return Boolean(row);
}

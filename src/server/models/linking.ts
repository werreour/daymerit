import { accountCleanup } from './account-cleanup.js';
import { RECENT_AUTH_MS } from '../core/session.js';
import { linkEmailMatches, mergeGuard } from './bot-links.js';
import { messengerFor, type Messenger } from '../core/messenger.js';
import { notificationStatement } from './mail.js';
import {
  and,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { database, prepareSql } from './orm/client.js';
import {
  accountEmails,
  botThreads,
  botTurns,
  browserSessions,
  authRequests,
  emailChallenges,
  events,
  legacyMcpTokens,
  identityApprovals,
  linkedAccounts,
  oauthCodes,
  oauthGrants,
  userRubrics,
  users,
  shortcutTokens,
} from './orm/schema.js';
import type { Env } from '../core/types.js';

function approvedLinkWhere(requestHash: string, telegramId: string, userId: string) {
  return and(
    eq(authRequests.request_hash, requestHash),
    eq(authRequests.purpose, 'link'),
    eq(authRequests.sender_id, telegramId),
    eq(authRequests.provider, messengerFor(telegramId)),
    eq(authRequests.status, 'approved'),
    eq(authRequests.user_id, userId),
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
      .from(authRequests)
      .where(
        and(
          approvedLinkWhere(requestHash, telegramId, telegramOwnerId),
          eq(authRequests.target_user_id, emptyTargetUserId),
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
          eq(linkedAccounts.provider, messengerFor(telegramId)),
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
          provider: sql<string>`${messengerFor(telegramId)}`.as('provider'),
          provider_id: sql<string>`${telegramId}`.as('provider_id'),
          user_id: sql<string>`${userId}`.as('user_id'),
        })
        .from(authRequests)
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

export async function hasVerifiedEmail(env: Env, userId: string): Promise<boolean> {
  const row = await database(env)
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(and(eq(accountEmails.user_id, userId), isNotNull(accountEmails.verified_at)))
    .get();
  return Boolean(row);
}

export async function deleteTelegramLink(
  env: Env,
  userId: string,
  session: string,
  challenge: string,
  channel: Messenger = 'telegram',
): Promise<boolean> {
  const db = database(env);
  const now = Date.now();
  const proof = exists(
    db
      .select({ one: sql`1` })
      .from(authRequests)
      .innerJoin(
        linkedAccounts,
        and(
          eq(linkedAccounts.provider, channel),
          eq(authRequests.provider, linkedAccounts.provider),
          eq(linkedAccounts.provider_id, authRequests.sender_id),
          eq(linkedAccounts.user_id, authRequests.user_id),
        ),
      )
      .innerJoin(accountEmails, eq(accountEmails.user_id, authRequests.user_id))
      .innerJoin(
        browserSessions,
        and(
          eq(browserSessions.cookie_hash, session),
          eq(browserSessions.user_id, authRequests.user_id),
        ),
      )
      .where(
        and(
          eq(authRequests.request_hash, challenge),
          eq(authRequests.purpose, 'unlink'),
          eq(authRequests.status, 'approved'),
          eq(authRequests.user_id, userId),
          gt(authRequests.pending_until, now),
          eq(authRequests.session_hash, session),
          isNotNull(accountEmails.verified_at),
          eq(browserSessions.application, 'app'),
          gte(browserSessions.approved_at, now - RECENT_AUTH_MS),
          gt(browserSessions.expires_at, now),
        ),
      ),
  );
  const link = and(eq(linkedAccounts.provider, channel), eq(linkedAccounts.user_id, userId));
  const [unlinked] = await db.batch([
    db.delete(linkedAccounts).where(and(link, proof)).returning({ id: linkedAccounts.provider_id }),
    db
      .delete(browserSessions)
      .where(
        and(
          eq(browserSessions.user_id, userId),
          eq(browserSessions.auth_method, channel),
          sql`changes() = 1`,
        ),
      ),
    db.delete(authRequests).where(
      and(
        eq(authRequests.target_user_id, userId),
        inArray(authRequests.purpose, ['reauth', 'unlink']),
        notExists(
          db
            .select({ one: sql`1` })
            .from(linkedAccounts)
            .where(link),
        ),
      ),
    ),
  ]);
  return unlinked.length > 0;
}

export async function deleteAccountEmail(
  env: Env,
  userId: string,
  currentSessionCookieHash: string,
  { email, noticeId, challenge }: { email: string; noticeId: string; challenge: string },
  channel: Messenger = 'telegram',
): Promise<boolean> {
  const db = database(env);
  // Deleting the address consumes the approval through the removal trigger.
  const now = Date.now();
  const a = identityApprovals;
  const guard = exists(
    db
      .select({ one: sql`1` })
      .from(accountEmails)
      .innerJoin(a, and(eq(a.user_id, accountEmails.user_id), eq(a.email, accountEmails.email)))
      .innerJoin(
        linkedAccounts,
        and(
          eq(linkedAccounts.user_id, accountEmails.user_id),
          eq(linkedAccounts.provider, channel),
        ),
      )
      .innerJoin(
        browserSessions,
        and(
          eq(browserSessions.user_id, accountEmails.user_id),
          eq(browserSessions.cookie_hash, currentSessionCookieHash),
        ),
      )
      .where(
        and(
          eq(accountEmails.user_id, userId),
          eq(accountEmails.email, email),
          isNull(a.target),
          eq(a.id, challenge),
          eq(a.cookie_hash, currentSessionCookieHash),
          gt(a.expires_at, now),
          eq(browserSessions.application, 'app'),
          gte(browserSessions.approved_at, now - RECENT_AUTH_MS),
          gt(browserSessions.expires_at, now),
        ),
      ),
  );
  const results = await env.DB.batch([
    notificationStatement(env, noticeId, userId, 'removed', guard),
    prepareSql(
      env,
      db
        .delete(emailChallenges)
        .where(
          and(guard, or(eq(emailChallenges.user_id, userId), eq(emailChallenges.email, email))),
        ),
    ),
    prepareSql(
      env,
      db
        .delete(browserSessions)
        .where(
          and(
            guard,
            eq(browserSessions.user_id, userId),
            eq(browserSessions.auth_method, 'email'),
            ne(browserSessions.cookie_hash, currentSessionCookieHash),
          ),
        ),
    ),
    prepareSql(
      env,
      db
        .update(browserSessions)
        .set({ auth_method: channel })
        .where(
          and(
            guard,
            eq(browserSessions.cookie_hash, currentSessionCookieHash),
            eq(browserSessions.auth_method, 'email'),
          ),
        ),
    ),
    prepareSql(
      env,
      db
        .delete(accountEmails)
        .where(and(guard, eq(accountEmails.user_id, userId)))
        .returning({ id: accountEmails.user_id }),
    ),
  ]);
  return Boolean(results.at(-1)?.results.length);
}

export async function findTelegramIdForUser(
  env: Env,
  userId: string,
  channel: Messenger = 'telegram',
): Promise<string | null> {
  const row = await database(env)
    .select({ provider_id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, channel), eq(linkedAccounts.user_id, userId)))
    .get();
  return row?.provider_id ?? null;
}

export async function findUserIdForTelegram(env: Env, telegramId: string): Promise<string | null> {
  const row = await database(env)
    .select({ user_id: linkedAccounts.user_id })
    .from(linkedAccounts)
    .where(
      and(
        eq(linkedAccounts.provider, messengerFor(telegramId)),
        eq(linkedAccounts.provider_id, telegramId),
      ),
    )
    .get();
  return row?.user_id ?? null;
}

export async function canAdoptEmptyAccount(
  env: Env,
  emptyUserId: string,
  telegramOwnerId: string,
): Promise<boolean> {
  const db = database(env);
  const eligible = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, emptyUserId), webAccountAdoptable(db, emptyUserId, telegramOwnerId)))
    .get();
  return Boolean(eligible);
}

export async function approveDirectTelegramLink(
  env: Env,
  requestHash: string,
  targetUserId: string,
  telegramId: string,
): Promise<void> {
  const db = database(env);
  const now = Date.now();
  const noConflict = noConflictingTelegramLink(db, telegramId, targetUserId);
  await db.batch([
    db
      .update(authRequests)
      .set({ status: 'approved', approved_at: now, user_id: targetUserId })
      .where(
        and(
          eq(authRequests.request_hash, requestHash),
          eq(authRequests.purpose, 'link'),
          eq(authRequests.target_user_id, targetUserId),
          eq(authRequests.sender_id, telegramId),
          eq(authRequests.provider, messengerFor(telegramId)),
          eq(authRequests.status, 'pending'),
          gt(authRequests.pending_until, now),
          noConflict,
          linkEmailMatches(db, targetUserId),
          isNull(authRequests.merge_owner),
          exists(
            db
              .select({ one: sql`1` })
              .from(browserSessions)
              .where(
                and(
                  eq(browserSessions.cookie_hash, authRequests.session_hash),
                  eq(browserSessions.user_id, targetUserId),
                  eq(browserSessions.application, 'app'),
                  gt(browserSessions.expires_at, now),
                ),
              ),
          ),
        ),
      ),
    insertTelegramLinkQuery(db, requestHash, telegramId, targetUserId),
  ]);
}

function webAccountAdoptable(
  db: ReturnType<typeof database>,
  target: string,
  telegramOwnerId: string,
) {
  return and(
    sql`${target}<>${telegramOwnerId}`,
    exists(
      db
        .select({ one: sql`1` })
        .from(users)
        .where(and(eq(users.id, target), eq(users.service, false), isNull(users.target_period))),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(linkedAccounts)
        .where(and(eq(linkedAccounts.user_id, target))),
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
        .from(shortcutTokens)
        .where(eq(shortcutTokens.user_id, target)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(events)
        .where(eq(events.user_id, target)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(botTurns)
        .where(eq(botTurns.user_id, target)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(botThreads)
        .where(eq(botThreads.user_id, target)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(oauthGrants)
        .where(and(eq(oauthGrants.user_id, target), eq(oauthGrants.revoked, 0))),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(userRubrics)
        .where(and(eq(userRubrics.user_id, target), gt(userRubrics.version, 1))),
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
        .from(shortcutTokens)
        .where(eq(shortcutTokens.user_id, emptyTargetUserId)),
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
        .from(users)
        .where(and(eq(users.id, emptyTargetUserId), isNotNull(users.target_period))),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(legacyMcpTokens)
        .where(eq(legacyMcpTokens.user_id, emptyTargetUserId)),
    ),
  );
}

async function buildAdoptionCleanupQueries(
  db: ReturnType<typeof database>,
  requestHash: string,
  emptyTargetUserId: string,
  telegramOwnerId: string,
  approved: SQL,
) {
  const removable = orphanAccountRemovableGuard(db, emptyTargetUserId, telegramOwnerId, approved);
  return [
    // Even when a revoked grant keeps the old account row, its pending
    // credentials must never survive a successful transfer.
    db.delete(oauthCodes).where(and(eq(oauthCodes.user_id, emptyTargetUserId), approved)),
    db.delete(emailChallenges).where(and(eq(emailChallenges.user_id, emptyTargetUserId), approved)),
    db
      .delete(authRequests)
      .where(
        and(
          eq(authRequests.target_user_id, emptyTargetUserId),
          eq(authRequests.purpose, 'link'),
          eq(authRequests.status, 'pending'),
          ne(authRequests.request_hash, requestHash),
          approved,
        ),
      ),
    ...(await accountCleanup(db, emptyTargetUserId, removable!)),
  ] as const;
}

export async function approveEmptyAccountAdoption(
  env: Env,
  requestHash: string,
  emptyTargetUserId: string,
  telegramOwnerId: string,
  telegramId: string,
  proof: string,
): Promise<void> {
  if (emptyTargetUserId === telegramOwnerId) {
    return;
  }
  const db = database(env);
  const now = Date.now();
  const noConflict = noConflictingTelegramLink(db, telegramId, telegramOwnerId);
  const approved = approvedAdoptionGuard(
    db,
    requestHash,
    telegramId,
    telegramOwnerId,
    emptyTargetUserId,
  );
  const cleanup = await buildAdoptionCleanupQueries(
    db,
    requestHash,
    emptyTargetUserId,
    telegramOwnerId,
    approved,
  );
  await db.batch([
    db
      .update(authRequests)
      .set({ status: 'approved', approved_at: now, user_id: telegramOwnerId })
      .where(
        and(
          eq(authRequests.request_hash, requestHash),
          eq(authRequests.purpose, 'link'),
          eq(authRequests.target_user_id, emptyTargetUserId),
          eq(authRequests.sender_id, telegramId),
          eq(authRequests.provider, messengerFor(telegramId)),
          eq(authRequests.status, 'pending'),
          gt(authRequests.pending_until, now),
          mergeGuard(db, telegramOwnerId, telegramId, emptyTargetUserId, 'keepBot', proof),
          webAccountAdoptable(db, emptyTargetUserId, telegramOwnerId),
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
    .select({ user_id: authRequests.user_id })
    .from(authRequests)
    .innerJoin(
      linkedAccounts,
      and(
        eq(linkedAccounts.provider, messengerFor(telegramId)),
        eq(linkedAccounts.provider_id, telegramId),
        eq(linkedAccounts.user_id, authRequests.user_id),
      ),
    )
    .where(
      and(
        eq(authRequests.request_hash, requestHash),
        eq(authRequests.purpose, 'link'),
        eq(authRequests.sender_id, telegramId),
        eq(authRequests.provider, messengerFor(telegramId)),
        eq(authRequests.status, 'approved'),
        eq(authRequests.user_id, canonicalUserId),
      ),
    )
    .get();
  return Boolean(row);
}

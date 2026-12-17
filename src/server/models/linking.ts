import { mergeGuard } from './bot-links.js';
import { messengerFor, type Messenger } from '../core/messenger.js';
import { notificationStatement } from './mail.js';
import {
  and,
  eq,
  exists,
  gt,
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
import { database, prepareSql } from './orm/client.js';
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
  shortcutTokens,
} from './orm/schema.js';
import { timestamp } from '../core/clock.js';
import type { Env } from '../core/types.js';

function approvedLinkWhere(requestHash: string, telegramId: string, userId: string) {
  return and(
    eq(browserSessions.request_hash, requestHash),
    eq(browserSessions.purpose, 'link'),
    eq(browserSessions.telegram_user_id, telegramId),
    eq(browserSessions.auth_method, messengerFor(telegramId)),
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

export async function deleteTelegramLink(
  env: Env,
  userId: string,
  session: string,
  challenge: string,
  channel: Messenger = 'telegram',
): Promise<boolean> {
  const db = database(env);
  const now = timestamp();
  const proof = sql`EXISTS(SELECT 1 FROM browser_sessions p
    JOIN linked_accounts l ON l.provider=${channel} AND p.auth_method=l.provider AND l.provider_id=p.telegram_user_id AND l.user_id=p.user_id
    JOIN account_emails a ON a.user_id=p.user_id
    JOIN browser_sessions b ON b.cookie_hash=${session} AND b.user_id=p.user_id
    WHERE p.request_hash=${challenge} AND p.purpose='unlink' AND p.status='approved'
    AND p.user_id=${userId} AND p.pending_until>${now} AND json_extract(p.metadata,'$.session')=${session}
    AND a.verified_at IS NOT NULL AND b.status='approved' AND b.expires_at>${now})`;
  const [unlinked] = await db.batch([
    db
      .delete(linkedAccounts)
      .where(and(eq(linkedAccounts.provider, channel), eq(linkedAccounts.user_id, userId), proof))
      .returning({ id: linkedAccounts.provider_id }),
    db
      .delete(browserSessions)
      .where(
        and(
          eq(browserSessions.user_id, userId),
          eq(browserSessions.auth_method, channel),
          sql`changes() = 1`,
        ),
      ),
    db
      .delete(browserSessions)
      .where(
        and(
          eq(browserSessions.target_user_id, userId),
          sql`purpose IN ('reauth','unlink')`,
          sql`NOT EXISTS(SELECT 1 FROM linked_accounts WHERE user_id=${userId} AND provider=${channel})`,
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
  const now = timestamp();
  const guard = sql`EXISTS (SELECT 1 FROM account_emails e
    JOIN identity_approvals p ON p.user_id=e.user_id AND p.email=e.email AND p.target IS NULL
      AND p.id=${challenge} AND p.cookie_hash=${currentSessionCookieHash} AND p.expires_at>${now}
    JOIN linked_accounts l ON l.user_id=e.user_id AND l.provider=${channel}
    JOIN browser_sessions b ON b.user_id=e.user_id AND b.cookie_hash=${currentSessionCookieHash}
    WHERE e.user_id=${userId} AND e.email=${email} AND b.status='approved' AND b.expires_at>${now})`;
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
  const [userEvents, userTurns, userThreads, activeGrants, settingsOrLinks, ownerEmails] =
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
      // D1 allows five terms per compound SELECT. Add future checks to the batch.
      unionAll(
        db
          .select({ user_id: users.id })
          .from(users)
          .where(and(eq(users.id, emptyUserId), eq(users.service, true))),
        db
          .select({ user_id: linkedAccounts.user_id })
          .from(linkedAccounts)
          .where(eq(linkedAccounts.user_id, emptyUserId)),
        db
          .select({ user_id: shortcutTokens.user_id })
          .from(shortcutTokens)
          .where(eq(shortcutTokens.user_id, emptyUserId)),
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
    settingsOrLinks.length > 0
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
          eq(browserSessions.auth_method, messengerFor(telegramId)),
          eq(browserSessions.status, 'pending'),
          gt(browserSessions.pending_until, now),
          noConflict,
          sql`json_extract(metadata,'$.mergeOwner') IS NULL`,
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
        .where(and(eq(linkedAccounts.user_id, browserSessions.target_user_id))),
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
        .where(eq(shortcutTokens.user_id, browserSessions.target_user_id)),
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
  proof: string,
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
          eq(browserSessions.auth_method, messengerFor(telegramId)),
          eq(browserSessions.status, 'pending'),
          gt(browserSessions.pending_until, now),
          mergeGuard(db, telegramOwnerId, telegramId, emptyTargetUserId, 'keepBot', proof),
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
        eq(linkedAccounts.provider, messengerFor(telegramId)),
        eq(linkedAccounts.provider_id, telegramId),
        eq(linkedAccounts.user_id, browserSessions.user_id),
      ),
    )
    .where(
      and(
        eq(browserSessions.request_hash, requestHash),
        eq(browserSessions.purpose, 'link'),
        eq(browserSessions.telegram_user_id, telegramId),
        eq(browserSessions.auth_method, messengerFor(telegramId)),
        eq(browserSessions.status, 'approved'),
        eq(browserSessions.user_id, canonicalUserId),
      ),
    )
    .get();
  return Boolean(row);
}

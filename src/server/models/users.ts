import { userFields } from './orm/user-fields.js';
import { signupStatements } from './campaign.js';
import { userBrowserSessionsWhere } from './sessions.js';
import { notificationStatement } from './mail.js';
import { and, eq, inArray, isNull, notExists, or, sql } from 'drizzle-orm';
import { database, prepareSql } from './orm/client.js';
import { emptyGuide as initialGuide } from './orm/initial-guide.js';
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
  oauthTokens,
  shortcutTokens,
  userDailySummaries,
  userMonthlySummaries,
  userRevisions,
  userRubrics,
  users,
  userTargets,
} from './orm/schema.js';
import { fail } from '../../shared/errors.js';
import {
  SUPPORTED_LANGUAGES,
  normalizeLanguage,
  type LanguageCode,
} from '../../shared/i18n/languages.js';
import type { Env, Profile, User } from '../core/types.js';
import { DEFAULT_TARGET, pointTargetSchema } from '../../shared/targets.js';
import type { Theme } from '../../shared/theme.js';

export const languages = SUPPORTED_LANGUAGES;
export const emptyGuide = initialGuide;

export function languageCode(value: unknown = 'en'): LanguageCode {
  return normalizeLanguage(value);
}

export async function ensureUser(
  env: Env,
  userId: string,
  language: unknown = 'en',
): Promise<User> {
  const db = database(env);
  const existing = await db.select(userFields).from(users).where(eq(users.id, userId)).get();
  if (existing) {
    return existing;
  }
  await db.batch([
    db
      .insert(users)
      .values({ id: userId, language: languageCode(language) })
      .onConflictDoNothing({ target: users.id }),
    db
      .insert(userRevisions)
      .values({ user_id: userId })
      .onConflictDoNothing({ target: userRevisions.user_id }),
    db
      .insert(userRubrics)
      .values({ user_id: userId, document: JSON.stringify(emptyGuide) })
      .onConflictDoNothing({ target: userRubrics.user_id }),
  ]);
  const created = await db.select(userFields).from(users).where(eq(users.id, userId)).get();
  if (!created) {
    throw Error('Account could not be created.');
  }
  return created;
}

export async function findUser(env: Env, userId: string): Promise<User | null> {
  if (!userId) {
    return null;
  }
  const row = await database(env).select(userFields).from(users).where(eq(users.id, userId)).get();
  return row ?? null;
}

export async function accountExists(env: Env, userId: string): Promise<boolean> {
  if (!userId) {
    return false;
  }
  const row = await database(env)
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return Boolean(row);
}

function newTelegramLinkGuard(
  db: ReturnType<typeof database>,
  telegramId: string,
  candidateId: string,
) {
  return and(
    notExists(
      db
        .select({ one: sql`1` })
        .from(linkedAccounts)
        .where(
          and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.provider_id, telegramId)),
        ),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(accountEmails)
        .where(eq(accountEmails.user_id, candidateId)),
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(linkedAccounts)
        .where(
          and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.user_id, candidateId)),
        ),
    ),
  );
}

async function findTelegramLinkedUserId(env: Env, telegramId: string): Promise<string | null> {
  const row = await database(env)
    .select({ user_id: linkedAccounts.user_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.provider_id, telegramId)))
    .get();
  return row?.user_id ?? null;
}

async function isNumericAccountReserved(env: Env, userId: string): Promise<boolean> {
  const email = await database(env)
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, userId))
    .get();
  if (email) {
    return true;
  }
  const telegram = await database(env)
    .select({ user_id: linkedAccounts.user_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.user_id, userId)))
    .get();
  return Boolean(telegram);
}

async function createTelegramLinkedAccount(
  env: Env,
  telegramId: string,
  candidateId: string,
  language: string,
  visit?: string,
): Promise<void> {
  const guard = newTelegramLinkGuard(database(env), telegramId, candidateId);
  await env.DB.batch([
    prepareSql(
      env,
      sql`
        INSERT INTO users(id, language)
        SELECT ${candidateId}, ${language}
        WHERE ${guard}
        ON CONFLICT(id) DO NOTHING
      `,
    ),
    ...signupStatements(env, visit),
    prepareSql(
      env,
      sql`
        INSERT INTO user_revisions(user_id)
        SELECT ${candidateId}
        WHERE ${guard}
        ON CONFLICT(user_id) DO NOTHING
      `,
    ),
    prepareSql(
      env,
      sql`
        INSERT INTO user_rubrics(user_id, document)
        SELECT ${candidateId}, ${JSON.stringify(emptyGuide)}
        WHERE ${guard}
        ON CONFLICT(user_id) DO NOTHING
      `,
    ),
    prepareSql(
      env,
      sql`
        INSERT INTO linked_accounts(provider, provider_id, user_id)
        SELECT 'telegram', ${telegramId}, ${candidateId}
        WHERE ${guard}
        ON CONFLICT(provider, provider_id) DO NOTHING
      `,
    ),
  ]);
}

export async function telegramAccount(
  env: Env,
  telegramId: string,
  language: unknown = 'en',
  visit?: string,
): Promise<User> {
  const id = String(telegramId);
  if (!/^[1-9]\d{0,19}$/.test(id)) {
    fail('Invalid Telegram identity.', 400);
  }
  const linked = await findTelegramLinkedUserId(env, id);
  if (linked) {
    const user = await findUser(env, linked);
    if (!user) {
      fail('Account is not available.', 403);
    }
    return user;
  }
  const normalizedLanguage = languageCode(language);
  const reserved = await isNumericAccountReserved(env, id);
  const candidateId = reserved ? `acct_${crypto.randomUUID()}` : id;
  await createTelegramLinkedAccount(env, id, candidateId, normalizedLanguage, visit);
  let resolved = await findTelegramLinkedUserId(env, id);
  if (!resolved && !reserved) {
    await createTelegramLinkedAccount(
      env,
      id,
      `acct_${crypto.randomUUID()}`,
      normalizedLanguage,
      visit,
    );
    resolved = await findTelegramLinkedUserId(env, id);
  }
  if (!resolved) {
    throw Error('Account could not be created.');
  }
  const user = await findUser(env, resolved);
  if (!user) {
    fail('Account is not available.', 403);
  }
  return user;
}

export async function profileForUser(env: Env, user: User): Promise<Profile> {
  const db = database(env);
  const [emailRows, telegramRows, targetRows, shortcutRows, mcpGrantRows] = await db.batch([
    db
      .select({ email: accountEmails.email, verified_at: accountEmails.verified_at })
      .from(accountEmails)
      .where(eq(accountEmails.user_id, user.id))
      .limit(1),
    db
      .select({ provider_id: linkedAccounts.provider_id })
      .from(linkedAccounts)
      .where(and(eq(linkedAccounts.user_id, user.id), eq(linkedAccounts.provider, 'telegram')))
      .limit(1),
    db
      .select({ period: userTargets.period, points: userTargets.points })
      .from(userTargets)
      .where(eq(userTargets.user_id, user.id))
      .limit(1),
    db
      .select({ created_at: shortcutTokens.created_at, last_used_at: shortcutTokens.last_used_at })
      .from(shortcutTokens)
      .where(eq(shortcutTokens.user_id, user.id))
      .limit(1),
    db
      .select({ id: oauthGrants.id })
      .from(oauthGrants)
      .where(and(eq(oauthGrants.user_id, user.id), eq(oauthGrants.revoked, 0)))
      .limit(1),
  ]);
  const target = targetRows[0];
  const email = emailRows[0];
  const telegram = telegramRows[0];
  const shortcut = shortcutRows[0];
  return {
    ...user,
    target: target
      ? { ...pointTargetSchema.parse(target), usesDefaultTarget: false }
      : { ...DEFAULT_TARGET },
    shortcut: shortcut
      ? { configured: true, createdAt: shortcut.created_at, lastUsedAt: shortcut.last_used_at }
      : { configured: false, createdAt: null, lastUsedAt: null },
    hasMcpConnection: Boolean(mcpGrantRows[0]),
    email: email?.email || null,
    emailVerified: Boolean(email?.verified_at),
    telegram: telegram ? { id: telegram.provider_id } : null,
    whatsapp: { implemented: false, linked: false },
  };
}

export async function accountVerifiedForConnections(env: Env, userId: string): Promise<boolean> {
  const unverified = await database(env)
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(and(eq(accountEmails.user_id, userId), isNull(accountEmails.verified_at)))
    .get();
  return !unverified;
}

export async function updateUserPreferences(
  env: Env,
  userId: string,
  changes: { language?: string; theme?: Theme; time_zone?: string },
): Promise<void> {
  await database(env).update(users).set(changes).where(eq(users.id, userId)).run();
}

export async function setUserTimeZoneIfUnset(
  env: Env,
  userId: string,
  timeZone: string,
): Promise<string | null> {
  const updated = await database(env)
    .update(users)
    .set({ time_zone: timeZone })
    .where(and(eq(users.id, userId), isNull(users.time_zone)))
    .returning({ time_zone: users.time_zone })
    .get();
  if (updated) {
    return updated.time_zone;
  }
  const current = await database(env)
    .select({ time_zone: users.time_zone })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return current?.time_zone ?? null;
}

export async function deleteAccount(env: Env, userId: string, noticeId?: string): Promise<void> {
  const db = database(env);
  const userGrantIds = db
    .select({ id: oauthGrants.id })
    .from(oauthGrants)
    .where(eq(oauthGrants.user_id, userId));
  const userEmails = db
    .select({ email: accountEmails.email })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, userId));
  const sessionFilter = userBrowserSessionsWhere(db, userId);
  // Delete events before user_revisions/summaries so event delete triggers do not recreate rows.
  await env.DB.batch([
    prepareSql(
      env,
      sql`DELETE FROM mail_jobs WHERE user_id=${userId} OR (email IN (SELECT email FROM account_emails WHERE user_id=${userId}) AND kind IN ('register','reset'))`,
    ),
    ...(noticeId ? [notificationStatement(env, noticeId, userId, 'deleted')] : []),
    prepareSql(env, db.delete(events).where(eq(events.user_id, userId))),
    prepareSql(env, db.delete(userDailySummaries).where(eq(userDailySummaries.user_id, userId))),
    prepareSql(
      env,
      db.delete(userMonthlySummaries).where(eq(userMonthlySummaries.user_id, userId)),
    ),
    prepareSql(env, db.delete(userRubrics).where(eq(userRubrics.user_id, userId))),
    prepareSql(env, db.delete(userRevisions).where(eq(userRevisions.user_id, userId))),
    prepareSql(env, db.delete(userTargets).where(eq(userTargets.user_id, userId))),
    prepareSql(env, db.delete(shortcutTokens).where(eq(shortcutTokens.user_id, userId))),
    prepareSql(env, db.delete(oauthTokens).where(inArray(oauthTokens.grant_id, userGrantIds))),
    prepareSql(env, db.delete(oauthGrants).where(eq(oauthGrants.user_id, userId))),
    prepareSql(env, db.delete(oauthCodes).where(eq(oauthCodes.user_id, userId))),
    prepareSql(env, sql`DELETE FROM mcp_tokens WHERE user_id = ${userId}`),
    prepareSql(
      env,
      db
        .delete(emailChallenges)
        .where(or(eq(emailChallenges.user_id, userId), inArray(emailChallenges.email, userEmails))),
    ),
    prepareSql(env, db.delete(browserSessions).where(sessionFilter)),
    prepareSql(env, db.delete(accountEmails).where(eq(accountEmails.user_id, userId))),
    prepareSql(env, db.delete(linkedAccounts).where(eq(linkedAccounts.user_id, userId))),
    prepareSql(
      env,
      sql`DELETE FROM bot_operations WHERE json_extract(arguments, '$.userId') = ${userId}`,
    ),
    prepareSql(env, db.delete(botTurns).where(eq(botTurns.user_id, userId))),
    prepareSql(env, db.delete(botThreads).where(eq(botThreads.user_id, userId))),
    prepareSql(env, db.delete(users).where(eq(users.id, userId))),
  ]);
}

import { insertWhen } from './orm/insert-when.js';
import { databaseNow } from './orm/dates.js';
import { createAccountId } from '../core/account-id.js';
import { accountCleanup } from './account-cleanup.js';
import { messengerFor, whatsappConfig, discordConfig } from '../core/messenger.js';
import { asUser, formatChanges, targetChanges, userFields } from './orm/user-fields.js';
import { signupStatements } from './campaign.js';
import { isHandoff, SESSION_SECONDS, userRequestsWhere } from './sessions.js';
import { hasMessengerRegistration, pendingAgreement } from './auth-requests.js';
import {
  and,
  exists,
  eq,
  inArray,
  isNotNull,
  isNull,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { database, prepareSql } from './orm/client.js';
import { emptyGuide as initialGuide } from './orm/initial-guide.js';
import {
  accountEmails,
  browserSessions,
  authRequests,
  emailChallenges,
  legacyMcpTokens,
  userRubrics,
  linkedAccounts,
  oauthCodes,
  oauthGrants,
  oauthTokens,
  shortcutTokens,
  users,
} from './orm/schema.js';
import { failCode, fail } from '../../shared/errors.js';
import {
  SUPPORTED_LANGUAGES,
  normalizeLanguage,
  type LanguageCode,
} from '../../shared/i18n/languages.js';
import type { Env, Profile, AuthRequest, User } from '../core/types.js';
import { DEFAULT_TARGET } from '../../shared/targets.js';
import type { Theme } from '../../shared/theme.js';

export const languages = SUPPORTED_LANGUAGES;
export const emptyGuide = initialGuide;

export function languageCode(value: unknown = 'en'): LanguageCode {
  return normalizeLanguage(value);
}

export async function findUser(
  env: Env,
  userId: string,
  requireAgreement = false,
): Promise<User | null> {
  if (!userId) {
    return null;
  }
  const row = await database(env)
    .select(userFields)
    .from(users)
    .where(and(eq(users.id, userId), requireAgreement ? eq(users.terms_accepted, true) : undefined))
    .get();
  return row ? asUser(row) : null;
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

function newMessengerLinkGuard(db: ReturnType<typeof database>, sender: string) {
  return notExists(
    db
      .select({ one: sql`1` })
      .from(linkedAccounts)
      .where(
        and(
          eq(linkedAccounts.provider, messengerFor(sender)),
          eq(linkedAccounts.provider_id, sender),
        ),
      ),
  );
}

export async function messengerRegistration(env: Env, sender: string) {
  const row = await database(env)
    .select({ id: linkedAccounts.user_id, accepted: users.terms_accepted })
    .from(linkedAccounts)
    .leftJoin(users, eq(users.id, linkedAccounts.user_id))
    .where(
      and(
        eq(linkedAccounts.provider, messengerFor(sender)),
        eq(linkedAccounts.provider_id, sender),
      ),
    )
    .get();
  if (row?.accepted === null) {
    failCode('ACCOUNT_UNAVAILABLE', 403);
  }
  return row;
}

// A Discord Gateway session may outlive the one-time ID conversion. Resolve
// the old binding only against this sender's current account, never by sender ID.
export async function ownsGatewaySession(env: Env, currentId: string, sessionOwner: string) {
  if (currentId === sessionOwner) {
    return true;
  }
  const previous = await database(env)
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, currentId), eq(users.replay_scope, sessionOwner)))
    .get();
  return Boolean(previous);
}

// Record a campaign conversion immediately after the user insert so that
// changes() refers to that insert for both registration paths.
export function newAccountStatements(
  env: Env,
  id: string,
  language: string,
  visit: string | null | undefined,
  guard: SQL,
) {
  return [
    prepareSql(env, insertWhen(users, { id, language, terms_accepted: true }, guard)),
    ...signupStatements(env, visit),
    prepareSql(
      env,
      insertWhen(userRubrics, { user_id: id, document: JSON.stringify(emptyGuide) }, guard),
    ),
  ];
}

async function createMessengerAccount(
  env: Env,
  sender: string,
  candidateId: string,
  language: string,
  registration?: { session: AuthRequest; visit: string | undefined },
): Promise<void> {
  const db = database(env);
  const proof = registration
    ? exists(
        db
          .select({ one: sql`1` })
          .from(authRequests)
          .where(
            and(
              pendingAgreement(registration.session.request_hash, sender),
              isNull(authRequests.user_id),
            ),
          ),
      )
    : undefined;
  const guard = and(newMessengerLinkGuard(db, sender), proof)!;
  const statements = [
    ...newAccountStatements(env, candidateId, language, registration?.visit, guard),
    prepareSql(
      env,
      insertWhen(
        linkedAccounts,
        {
          provider: messengerFor(sender),
          provider_id: sender,
          user_id: candidateId,
        },
        guard,
      ),
    ),
  ];
  if (registration) {
    statements.push(finishRegistration(env, registration.session, sender, candidateId));
  }
  await env.DB.batch(statements);
}

// Account creation, conversion and approval share a single D1 transaction.
// A competing registration or relink must never sign the browser into a different account.
function finishRegistration(env: Env, session: AuthRequest, sender: string, id: string) {
  const db = database(env);
  return prepareSql(
    env,
    db
      .update(authRequests)
      .set({
        status: 'approved',
        user_id: id,
        expires_at: isHandoff(session.cookie_hash)
          ? session.pending_until
          : sql`${databaseNow}+${SESSION_SECONDS * 1000}`,
        visit_digest: null,
      })
      .where(
        and(
          pendingAgreement(session.request_hash, sender),
          session.user_id ? eq(authRequests.user_id, id) : sql`changes()=1`,
          hasMessengerRegistration(db, sender, id, true),
        ),
      ),
  );
}

export async function acceptMessengerRegistration(
  env: Env,
  sender: string,
  language: unknown,
  web?: { session: AuthRequest; visit: string | undefined },
) {
  const db = database(env);
  const linked = await messengerRegistration(env, sender);
  if (!linked) {
    if (web?.session.user_id) {
      failCode('SIGN_IN_EXPIRED', 409);
    }
    await createMessengerAccount(env, sender, createAccountId(), languageCode(language), web);
    return;
  }
  if (web && web.session.user_id !== linked.id) {
    failCode('SIGN_IN_EXPIRED', 409);
  }
  if (!web && linked.accepted) {
    return;
  }
  const update = db
    .update(users)
    .set({ terms_accepted: true })
    .where(
      and(
        eq(users.id, linked.id),
        exists(
          db
            .select({ one: sql`1` })
            .from(linkedAccounts)
            .where(
              and(
                eq(linkedAccounts.provider, messengerFor(sender)),
                eq(linkedAccounts.provider_id, sender),
                eq(linkedAccounts.user_id, linked.id),
              ),
            ),
        ),
        web
          ? exists(
              db
                .select({ one: sql`1` })
                .from(authRequests)
                .where(pendingAgreement(web.session.request_hash, sender)),
            )
          : undefined,
      ),
    );
  if (web) {
    await env.DB.batch([
      prepareSql(env, update),
      finishRegistration(env, web.session, sender, linked.id),
    ]);
  } else {
    await update.run();
  }
}

export async function acceptBotRegistration(
  env: Env,
  telegramId: string,
  language: unknown = 'en',
): Promise<User> {
  const id = String(telegramId);
  if (!/^[1-9]\d{0,19}$/.test(id)) {
    fail('Invalid Telegram identity.', 400);
  }
  await acceptMessengerRegistration(env, id, language);
  const linked = await messengerRegistration(env, id);
  if (!linked?.accepted) {
    throw Error('Account could not be created.');
  }
  const user = await findUser(env, linked.id);
  if (!user) {
    failCode('ACCOUNT_UNAVAILABLE', 403);
  }
  return user;
}

function emailQuery(db: ReturnType<typeof database>, userId: string) {
  return db
    .select({ email: accountEmails.email, verified_at: accountEmails.verified_at })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, userId))
    .limit(1);
}
function messengerQuery(db: ReturnType<typeof database>, userId: string) {
  return db
    .select({ provider: linkedAccounts.provider, provider_id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(
      and(
        eq(linkedAccounts.user_id, userId),
        inArray(linkedAccounts.provider, ['telegram', 'whatsapp', 'discord']),
      ),
    )
    .limit(3);
}

export function profileEmail(env: Env, userId: string) {
  return emailQuery(database(env), userId).get();
}
export function profileMessengers(env: Env, userId: string) {
  return messengerQuery(database(env), userId).all();
}
export async function profileForUser(env: Env, user: User): Promise<Profile> {
  const db = database(env);
  const [emailRows, messengerRows, shortcutRows, mcpGrantRows] = await db.batch([
    emailQuery(db, user.id),
    messengerQuery(db, user.id),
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

  const email = emailRows[0];
  const discord = discordConfig(env);
  const whatsapp = whatsappConfig(env);
  const username = env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '');
  const telegram = messengerRows.find((row) => row.provider === 'telegram');
  const shortcut = shortcutRows[0];
  return {
    ...user,
    target: user.target ?? { ...DEFAULT_TARGET },
    shortcut: shortcut
      ? {
          configured: true,
          createdAt: Math.floor(shortcut.created_at / 1000),
          lastUsedAt:
            shortcut.last_used_at === null ? null : Math.floor(shortcut.last_used_at / 1000),
        }
      : { configured: false, createdAt: null, lastUsedAt: null },
    hasMcpConnection: Boolean(mcpGrantRows[0]),
    email: email?.email || null,
    emailVerified: Boolean(email?.verified_at),
    telegram: telegram ? { id: telegram.provider_id } : null,
    ...(env.TELEGRAM_BOT_TOKEN &&
      username &&
      /^[a-zA-Z0-9_]{5,32}$/.test(username) && { telegramBotUsername: username }),
    ...(whatsapp && { whatsappBotPhone: whatsapp.phone }),
    discord: {
      implemented: Boolean(discord),
      ...(discord && { botId: discord.appId }),
      linked: messengerRows.some((row) => row.provider === 'discord'),
    },
    whatsapp: {
      implemented: Boolean(whatsapp),
      linked: messengerRows.some((row) => row.provider === 'whatsapp'),
    },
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
  changes: {
    voice_language?: string | null;
    language?: string;
    theme?: Theme;
    time_zone?: string;
    target?: import('../../shared/targets.js').PointTarget;
    calendar_format?: NonNullable<User['calendar_format']>;
  },
  initializeCalendar = false,
) {
  const { calendar_format: format, target, ...settings } = changes;
  // Preserve a concurrent edit made after this browser loaded the account.
  const row = await database(env)
    .update(users)
    .set({
      ...settings,
      ...(target ? targetChanges(target) : {}),
      ...(format ? formatChanges(format, initializeCalendar) : {}),
      ...(initializeCalendar && settings.time_zone
        ? { time_zone: sql`coalesce(${users.time_zone},${settings.time_zone})` }
        : {}),
    })
    .where(eq(users.id, userId))
    .returning(userFields)
    .get();
  return row ? asUser(row) : undefined;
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

export async function deleteAccount(env: Env, userId: string) {
  const db = database(env);
  const grantIds = db
    .select({ id: oauthGrants.id })
    .from(oauthGrants)
    .where(eq(oauthGrants.user_id, userId));
  const verified = db
    .select({ email: accountEmails.email })
    .from(accountEmails)
    .where(and(eq(accountEmails.user_id, userId), isNotNull(accountEmails.verified_at)));
  const cleanup = await accountCleanup(db, userId, sql`1`);
  const [recipients, ...results] = await db.batch([
    db
      .select({ email: accountEmails.email, language: users.language })
      .from(users)
      .innerJoin(accountEmails, eq(accountEmails.user_id, users.id))
      .where(and(eq(users.id, userId), isNotNull(accountEmails.verified_at))),
    db.delete(shortcutTokens).where(eq(shortcutTokens.user_id, userId)),
    db.delete(oauthTokens).where(inArray(oauthTokens.grant_id, grantIds)),
    db.delete(oauthGrants).where(eq(oauthGrants.user_id, userId)),
    db.delete(oauthCodes).where(eq(oauthCodes.user_id, userId)),
    db.delete(legacyMcpTokens).where(eq(legacyMcpTokens.user_id, userId)),
    db
      .delete(emailChallenges)
      .where(
        or(
          eq(emailChallenges.user_id, userId),
          and(
            isNull(emailChallenges.user_id),
            eq(emailChallenges.purpose, 'register'),
            inArray(emailChallenges.email, verified),
          ),
        ),
      ),
    db.delete(authRequests).where(userRequestsWhere(db, userId)),
    db.delete(browserSessions).where(eq(browserSessions.user_id, userId)),
    db.delete(accountEmails).where(eq(accountEmails.user_id, userId)),
    db.delete(linkedAccounts).where(eq(linkedAccounts.user_id, userId)),
    ...cleanup,
  ]);
  // The primary key scopes this to one account. D1 also counts cascaded rows.
  return (results.at(-1)?.meta.changes ?? 0) > 0 ? recipients[0] : undefined;
}

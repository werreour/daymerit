import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  EMAIL_CHALLENGE_PURPOSES,
  type EmailChallengePurpose,
} from '../../../shared/account-api.js';
import { publicOrigin } from '../../../shared/config.js';
import { fail, HttpError } from '../../../shared/errors.js';
import { text } from '../../../shared/schemas.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import { passwordSalt, randomSecret } from '../../core/passwords.js';
import type { EmailAccount, Env } from '../../core/types.js';
import { listLocalEmailPreview } from '../../models/email-preview.js';
import { findTelegramIdForUser } from '../../models/linking.js';
import { database, prepareSql } from '../../models/orm/client.js';
import {
  accountEmails,
  browserSessions,
  emailChallenges,
  linkedAccounts,
  oauthCodes,
  oauthGrants,
  shortcutTokens,
  users,
} from '../../models/orm/schema.js';
import { emptyGuide } from '../../models/users.js';
import { localMail, sendAccountEmail } from './mail.js';

export { listLocalEmailPreview };

const RESET_CHALLENGE_SECONDS = 1800;
const VERIFY_CHALLENGE_SECONDS = 86400;
const PRUNE_BATCH_SIZE = 100;

export interface Challenge {
  hash: string;
  purpose: EmailChallengePurpose;
  email: string;
  user_id: string | null;
  language: string;
  expires_at: number;
  used_at: number | null;
  password_salt: string;
}

function activeChallengeWhere(challengeHash: string, now: number) {
  return and(
    eq(emailChallenges.hash, challengeHash),
    isNull(emailChallenges.used_at),
    gt(emailChallenges.expires_at, now),
  );
}

function activeChallengeGuard(
  db: ReturnType<typeof database>,
  challengeHash: string,
  now: number,
): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(emailChallenges)
      .where(activeChallengeWhere(challengeHash, now)),
  );
}

function userExistsGuard(db: ReturnType<typeof database>, userId: string): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(users)
      .where(eq(users.id, userId)),
  );
}

function ownedAccountProofGuard(
  db: ReturnType<typeof database>,
  userId: string,
  email: string,
  digest: string,
  salt: string,
): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(accountEmails)
      .where(
        and(
          eq(accountEmails.user_id, userId),
          eq(accountEmails.email, email),
          eq(accountEmails.password_scheme, 'pbkdf2-hmac-v1'),
          eq(accountEmails.password_hash, digest),
          eq(accountEmails.salt, salt),
        ),
      ),
  );
}

const challengePurposes: ReadonlySet<string> = new Set(EMAIL_CHALLENGE_PURPOSES);

function isChallengePurpose(value: string): value is Challenge['purpose'] {
  return challengePurposes.has(value);
}

export function emailValue(value: unknown): string {
  const email = text(value, 254, 'Email').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fail('Enter a valid email address.');
  }
  return email;
}

// Synchronous builder using covering email_challenges_expiry index + rowid delete.
export function buildPruneExpiredChallengesQuery(db: ReturnType<typeof database>, now: number) {
  const expired = db
    .select({ rowid: sql`rowid` })
    .from(emailChallenges)
    .where(lte(emailChallenges.expires_at, now))
    .orderBy(asc(emailChallenges.expires_at))
    .limit(PRUNE_BATCH_SIZE);
  return db.delete(emailChallenges).where(inArray(sql`rowid`, expired));
}

export async function deliver(
  request: Request,
  env: Env,
  email: string,
  purpose: Challenge['purpose'],
  language: string,
  userId: string | null,
): Promise<void> {
  const token = randomSecret();
  const now = timestamp();
  const digest = await hash(token);
  const ttl = purpose === 'reset' ? RESET_CHALLENGE_SECONDS : VERIFY_CHALLENGE_SECONDS;
  const db = database(env);
  await db.batch([
    buildPruneExpiredChallengesQuery(db, now),
    db.insert(emailChallenges).values({
      hash: digest,
      purpose,
      email,
      user_id: userId,
      language,
      expires_at: now + ttl,
      created_at: now,
      password_salt: passwordSalt(),
    }),
  ]);
  const origin = localMail(request, env)
    ? new URL(request.url).origin
    : publicOrigin(env.PUBLIC_URL);
  const link = `${origin}/#email=${token}`;
  const emailKind =
    purpose === 'reset' ? 'reset' : purpose === 'change_email' ? 'change_email' : 'verify';
  try {
    await sendAccountEmail(request, env, email, language, link, emailKind);
  } catch (error) {
    await db.delete(emailChallenges).where(eq(emailChallenges.hash, digest)).run();
    throw error;
  }
}

export async function findActiveChallenge(env: Env, token: string): Promise<Challenge | null> {
  const digest = await hash(token);
  const row = await database(env)
    .select()
    .from(emailChallenges)
    .where(
      and(
        eq(emailChallenges.hash, digest),
        isNull(emailChallenges.used_at),
        gt(emailChallenges.expires_at, timestamp()),
      ),
    )
    .get();
  if (!row || !isChallengePurpose(row.purpose)) {
    return null;
  }
  return {
    hash: row.hash,
    purpose: row.purpose,
    email: row.email,
    user_id: row.user_id,
    language: row.language,
    expires_at: row.expires_at,
    used_at: row.used_at,
    password_salt: row.password_salt ?? '',
  };
}

export async function findEmailAccount(env: Env, email: string): Promise<EmailAccount | null> {
  const row = await database(env)
    .select()
    .from(accountEmails)
    .where(eq(accountEmails.email, email))
    .get();
  return row ?? null;
}

export async function findAccountEmailByUserId(
  env: Env,
  userId: string,
): Promise<EmailAccount | null> {
  const row = await database(env)
    .select()
    .from(accountEmails)
    .where(eq(accountEmails.user_id, userId))
    .get();
  return row ?? null;
}

export async function hasLinkedTelegram(env: Env, userId: string): Promise<boolean> {
  const telegramId = await findTelegramIdForUser(env, userId);
  return Boolean(telegramId);
}

export function registrationStatements(
  env: Env,
  challenge: Challenge,
  userId: string,
  digest: string,
  salt: string,
  now: number,
): D1PreparedStatement[] {
  const active = activeChallengeGuard(database(env), challenge.hash, now);
  return [
    prepareSql(
      env,
      sql`INSERT INTO users(id, language) SELECT ${userId}, ${challenge.language} WHERE ${active}`,
    ),
    prepareSql(env, sql`INSERT INTO user_revisions(user_id) SELECT ${userId} WHERE ${active}`),
    prepareSql(
      env,
      sql`
        INSERT INTO user_rubrics(user_id, document)
        SELECT ${userId}, ${JSON.stringify(emptyGuide)}
        WHERE ${active}
      `,
    ),
    ...attachmentStatements(env, challenge, userId, digest, salt, now),
  ];
}

export function attachmentStatements(
  env: Env,
  challenge: Challenge,
  userId: string,
  digest: string,
  salt: string,
  now: number,
): D1PreparedStatement[] {
  const db = database(env);
  const userExists = userExistsGuard(db, userId);
  return [
    prepareSql(
      env,
      db.insert(accountEmails).select((qb) =>
        qb
          .select({
            user_id: sql<string>`${userId}`.as('user_id'),
            email: sql<string>`${challenge.email}`.as('email'),
            password_hash: sql<string>`${digest}`.as('password_hash'),
            salt: sql<string>`${salt}`.as('salt'),
            created_at: sql<number>`${now}`.as('created_at'),
            verified_at: sql<number | null>`${now}`.as('verified_at'),
            password_scheme: sql<string>`'pbkdf2-hmac-v1'`.as('password_scheme'),
          })
          .from(emailChallenges)
          .where(and(activeChallengeWhere(challenge.hash, now), userExists)),
      ),
    ),
  ];
}

export function verificationStatements(
  env: Env,
  challenge: Challenge,
  userId: string,
  digest: string,
  salt: string,
  now: number,
): D1PreparedStatement[] {
  const db = database(env);
  const active = activeChallengeGuard(db, challenge.hash, now);
  const userExists = userExistsGuard(db, userId);
  return [
    prepareSql(
      env,
      db
        .update(accountEmails)
        .set({ verified_at: now })
        .where(
          and(
            eq(accountEmails.user_id, userId),
            eq(accountEmails.email, challenge.email),
            eq(accountEmails.password_scheme, 'pbkdf2-hmac-v1'),
            eq(accountEmails.password_hash, digest),
            eq(accountEmails.salt, salt),
            userExists,
            active,
          ),
        ),
    ),
  ];
}

function recoverySessionPredicate(db: ReturnType<typeof database>, userId: string): SQL {
  const linkedTelegramIds = db
    .select({ provider_id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.user_id, userId)));
  return or(
    eq(browserSessions.user_id, userId),
    eq(browserSessions.target_user_id, userId),
    and(
      isNull(browserSessions.user_id),
      inArray(browserSessions.telegram_user_id, linkedTelegramIds),
    ),
    and(isNull(browserSessions.user_id), eq(browserSessions.telegram_user_id, userId)),
  )!;
}

export function recoveryStatements(
  env: Env,
  challenge: Challenge,
  userId: string,
  digest: string,
  salt: string,
  now: number,
  legacyOnly = false,
): D1PreparedStatement[] {
  const db = database(env);
  const active = activeChallengeGuard(db, challenge.hash, now);
  const userExists = userExistsGuard(db, userId);
  const owned = ownedAccountProofGuard(db, userId, challenge.email, digest, salt);
  const emailFilters = [
    eq(accountEmails.user_id, userId),
    eq(accountEmails.email, challenge.email),
    userExists,
    active,
  ];
  if (legacyOnly) {
    emailFilters.push(eq(accountEmails.password_scheme, 'legacy-scrypt'));
  }
  return [
    prepareSql(
      env,
      db
        .update(accountEmails)
        .set({
          password_hash: digest,
          salt,
          verified_at: now,
          password_scheme: 'pbkdf2-hmac-v1',
        })
        .where(and(...emailFilters)),
    ),
    prepareSql(
      env,
      db
        .delete(browserSessions)
        .where(and(recoverySessionPredicate(db, userId), userExists, owned, active)),
    ),
    prepareSql(
      env,
      db
        .delete(shortcutTokens)
        .where(and(eq(shortcutTokens.user_id, userId), userExists, owned, active)),
    ),
    prepareSql(
      env,
      db
        .update(oauthGrants)
        .set({ revoked: 1 })
        .where(
          and(
            eq(oauthGrants.user_id, userId),
            eq(oauthGrants.revoked, 0),
            userExists,
            owned,
            active,
          ),
        ),
    ),
    prepareSql(
      env,
      db
        .update(oauthCodes)
        .set({ used: 1 })
        .where(
          and(eq(oauthCodes.user_id, userId), eq(oauthCodes.used, 0), userExists, owned, active),
        ),
    ),
    prepareSql(
      env,
      db
        .update(emailChallenges)
        .set({ used_at: now })
        .where(
          and(
            eq(emailChallenges.user_id, userId),
            ne(emailChallenges.hash, challenge.hash),
            isNull(emailChallenges.used_at),
            userExists,
            owned,
            active,
          ),
        ),
    ),
  ];
}

export function changeEmailStatements(
  env: Env,
  challenge: Challenge,
  currentEmail: EmailAccount,
  userId: string,
  digest: string,
  salt: string,
  now: number,
  preservePassword: boolean,
): D1PreparedStatement[] {
  const db = database(env);
  const active = activeChallengeGuard(db, challenge.hash, now);
  const userExists = userExistsGuard(db, userId);
  const owned = ownedAccountProofGuard(db, userId, challenge.email, digest, salt);
  const update = preservePassword
    ? db
        .update(accountEmails)
        .set({ email: challenge.email, verified_at: now })
        .where(
          and(
            eq(accountEmails.user_id, userId),
            eq(accountEmails.email, currentEmail.email),
            isNotNull(accountEmails.verified_at),
            eq(accountEmails.password_scheme, 'pbkdf2-hmac-v1'),
            eq(accountEmails.password_hash, digest),
            eq(accountEmails.salt, salt),
            userExists,
            active,
          ),
        )
    : db
        .update(accountEmails)
        .set({
          email: challenge.email,
          password_hash: digest,
          salt,
          verified_at: now,
          password_scheme: 'pbkdf2-hmac-v1',
        })
        .where(
          and(
            eq(accountEmails.user_id, userId),
            eq(accountEmails.email, currentEmail.email),
            isNotNull(accountEmails.verified_at),
            eq(accountEmails.password_scheme, 'legacy-scrypt'),
            userExists,
            active,
          ),
        );
  return [
    prepareSql(env, update),
    prepareSql(
      env,
      db
        .update(emailChallenges)
        .set({ used_at: now })
        .where(
          and(
            eq(emailChallenges.user_id, userId),
            ne(emailChallenges.hash, challenge.hash),
            isNull(emailChallenges.used_at),
            userExists,
            owned,
            active,
          ),
        ),
    ),
  ];
}

export function consumeChallengeStatement(
  env: Env,
  challengeHash: string,
  now: number,
): D1PreparedStatement {
  return prepareSql(
    env,
    database(env)
      .update(emailChallenges)
      .set({ used_at: now })
      .where(
        and(
          eq(emailChallenges.hash, challengeHash),
          isNull(emailChallenges.used_at),
          gt(emailChallenges.expires_at, now),
        ),
      )
      .returning({ hash: emailChallenges.hash }),
  );
}

export function consumeOwnedChallengeStatement(
  env: Env,
  challenge: Challenge,
  userId: string,
  digest: string,
  salt: string,
  now: number,
): D1PreparedStatement {
  const db = database(env);
  const owned = ownedAccountProofGuard(db, userId, challenge.email, digest, salt);
  const userExists = userExistsGuard(db, userId);
  return prepareSql(
    env,
    db
      .update(emailChallenges)
      .set({ used_at: now })
      .where(
        and(
          eq(emailChallenges.hash, challenge.hash),
          isNull(emailChallenges.used_at),
          gt(emailChallenges.expires_at, now),
          userExists,
          owned,
        ),
      )
      .returning({ hash: emailChallenges.hash }),
  );
}

export async function completeChallengeBatch(
  env: Env,
  statements: D1PreparedStatement[],
): Promise<void> {
  try {
    const results = await env.DB.batch(statements);
    if (!results.at(-1)?.results.length) {
      fail('This link is invalid or has expired.', 410);
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
      fail('This email is already linked. Sign in instead.', 409);
    }
    throw error;
  }
}

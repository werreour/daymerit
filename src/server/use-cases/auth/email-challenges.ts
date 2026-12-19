import { userRequestsWhere } from '../../models/sessions.js';
import { allowPreviewEmail } from '../../core/preview.js';
import { notificationStatement } from '../../models/mail.js';
import { and, eq, exists, gt, isNotNull, isNull, ne, sql, type SQL } from 'drizzle-orm';
import {
  EMAIL_CHALLENGE_PURPOSES,
  type EmailChallengePurpose,
} from '../../../shared/account-api.js';
import { publicOrigin } from '../../../shared/config.js';
import { failCode } from '../../../shared/errors.js';
import { text } from '../../../shared/schemas.js';
import { hash } from '../../core/crypto.js';
import { passwordSalt, randomSecret } from '../../core/passwords.js';
import type { EmailAccount, Env } from '../../core/types.js';
import { listLocalEmailPreview } from '../../models/email-preview.js';
import { database, prepareSql } from '../../models/orm/client.js';
import {
  accountEmails,
  browserSessions,
  authRequests,
  emailChallenges,
  mailJobs,
  oauthCodes,
  oauthGrants,
  shortcutTokens,
  users,
} from '../../models/orm/schema.js';
import { newAccountStatements } from '../../models/users.js';
import { localMail, sendAccountEmail } from './mail.js';

export { listLocalEmailPreview };

const RESET_CHALLENGE_SECONDS = 1800;
const VERIFY_CHALLENGE_SECONDS = 86400;

export interface Challenge {
  visit_digest?: string | null;
  source_email?: string | null;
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

export function emailValue(value: unknown, env?: Env): string {
  const email = text(value, 254, 'Email').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    failCode('INVALID_EMAIL');
  }
  if (env && !allowPreviewEmail(env, email)) {
    failCode('INVALID_EMAIL');
  }
  return email;
}

export async function deliver(
  request: Request,
  env: Env,
  email: string,
  purpose: Challenge['purpose'],
  language: string,
  userId: string | null,
  job?: {
    id: string;
    attempt: number;
    visit_digest?: string | null;
    token: string;
    created_at: number;
    source_email: string | null;
  },
): Promise<void> {
  const token = job?.token ?? randomSecret();
  const now = Date.now();
  const digest = await hash(token);
  const ttl = purpose === 'reset' ? RESET_CHALLENGE_SECONDS : VERIFY_CHALLENGE_SECONDS;
  const db = database(env);
  const values = {
    hash: digest,
    visit_digest: purpose === 'register' ? (job?.visit_digest ?? null) : null,
    source_email: job?.source_email ?? null,
    purpose,
    email,
    user_id: userId,
    language,
    expires_at: (job?.created_at ?? now) + ttl * 1000,
    created_at: now,
    password_salt: passwordSalt(),
  };
  // Recheck the claimed envelope in the same statement that stores its secret.
  const insert = job
    ? db.insert(emailChallenges).select((qb) =>
        qb
          .select({
            visit_digest: sql<string | null>`${values.visit_digest}`.as('visit_digest'),
            source_email: mailJobs.source_email,
            hash: sql<string>`${digest}`.as('hash'),
            purpose: sql<string>`${purpose}`.as('purpose'),
            email: mailJobs.email,
            user_id: mailJobs.user_id,
            language: mailJobs.language,
            expires_at: sql<number>`${values.expires_at}`.as('expires_at'),
            created_at: sql<number>`${now}`.as('created_at'),
            used_at: sql<null>`NULL`.as('used_at'),
            password_salt: sql<string>`${values.password_salt}`.as('password_salt'),
          })
          .from(mailJobs)
          .where(
            and(
              eq(mailJobs.id, job.id),
              eq(mailJobs.attempts, job.attempt),
              gt(mailJobs.expires_at, now),
            ),
          ),
      )
    : db.insert(emailChallenges).values(values);
  await insert.onConflictDoNothing().run();
  if (job) {
    const active = await findActiveChallenge(env, token);
    if (
      !active ||
      active.email !== email ||
      active.user_id !== userId ||
      active.purpose !== purpose
    ) {
      return;
    }
  }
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
        gt(emailChallenges.expires_at, Date.now()),
      ),
    )
    .get();
  if (!row || !isChallengePurpose(row.purpose)) {
    return null;
  }
  return {
    hash: row.hash,
    visit_digest: row.visit_digest,
    source_email: row.source_email,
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
    ...newAccountStatements(env, userId, challenge.language, challenge.visit_digest, active),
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

export function recoveryStatements(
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
  const owned = ownedAccountProofGuard(db, userId, challenge.email, digest, salt);
  const emailFilters = [
    eq(accountEmails.user_id, userId),
    eq(accountEmails.email, challenge.email),
    userExists,
    active,
  ];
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
      db.delete(authRequests).where(and(userRequestsWhere(db, userId), userExists, owned, active)),
    ),
    prepareSql(
      env,
      db
        .delete(browserSessions)
        .where(and(eq(browserSessions.user_id, userId), userExists, owned, active)),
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

  noticeId: string,
): D1PreparedStatement[] {
  const db = database(env);
  const active = activeChallengeGuard(db, challenge.hash, now);
  const userExists = userExistsGuard(db, userId);
  const owned = ownedAccountProofGuard(db, userId, challenge.email, digest, salt);
  const update = db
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
    );
  return [
    prepareSql(env, update),
    notificationStatement(
      env,
      noticeId,
      userId,
      { changedFrom: currentEmail.email },
      sql`changes()=1 AND ${active} AND ${owned}`,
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

export function consumeChallengeStatement(
  env: Env,
  userId: string,
  challengeHash: string,
  now: number,
): D1PreparedStatement {
  return prepareSql(
    env,
    database(env)
      .update(emailChallenges)
      .set({ used_at: now, user_id: userId, visit_digest: null })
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

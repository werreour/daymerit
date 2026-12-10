import { fail } from '../../../shared/errors.js';
import { text } from '../../../shared/schemas.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { clientProof, decoySalt, randomSecret, wrapClientHash } from '../../core/passwords.js';
import type { EmailAccount, Env, Session } from '../../core/types.js';
import { createApprovedSession, SESSION_SECONDS } from '../../models/sessions.js';
import { accountExists, findUser, languageCode, profileForUser } from '../../models/users.js';
import {
  attachmentStatements,
  type Challenge,
  changeEmailStatements,
  completeChallengeBatch,
  consumeChallengeStatement,
  consumeOwnedChallengeStatement,
  deliver,
  emailValue,
  findAccountEmailByUserId,
  findActiveChallenge,
  findEmailAccount,
  hasLinkedTelegram,
  listLocalEmailPreview,
  recoveryStatements,
  registrationStatements,
  verificationStatements,
} from '../../use-cases/auth/email-challenges.js';
import { localMail } from '../../use-cases/auth/mail.js';
import { enforceAuthLoginLimits, enforceMailSendLimits } from '../middlewares/rate-limit.js';
import { browserSession, sessionCookie } from '../middlewares/session.js';
import { isRecentSession } from '../../core/session.js';
import { json, readBody } from '../responses.js';

interface ChallengeContext {
  challenge: Challenge;
  existing: EmailAccount | null;
  currentEmail: EmailAccount | null;
  verifyPassword: boolean;
  settingPassword: boolean;
  requiresPassword: boolean;
  salt: string;
}

export async function signIn(
  request: Request,
  env: Env,
  userId: string,
  method = 'email',
  options?: { approvedAt?: number | undefined; revokeOtherSessions?: boolean | undefined },
): Promise<Response> {
  const account = await findUser(env, userId);
  if (!account) {
    fail('Account is not available.', 403);
  }
  const previous = await browserSession(request, env);
  const cookie = randomSecret();
  const now = timestamp();
  await createApprovedSession(
    env,
    {
      cookieHash: await hash(cookie),
      requestHash: await hash(randomSecret()),
      now,
      approvedAt: options?.approvedAt,
      userId,
      authMethod: method,
    },
    {
      replaceCookieHash: previous?.cookie_hash,
      revokeOtherSessionsForUser: options?.revokeOtherSessions ? userId : undefined,
    },
  );
  const user = await profileForUser(env, account);
  return json({ status: 'approved', user }, 200, {
    'Set-Cookie': sessionCookie(request, cookie, SESSION_SECONDS),
  });
}

export async function readEmailPreview(request: Request, env: Env): Promise<Response> {
  if (!localMail(request, env)) {
    fail('Route not found.', 404);
  }
  const messages = await listLocalEmailPreview(env);
  return json({ messages });
}

async function loadChallengeContext(
  env: Env,
  input: Record<string, unknown>,
): Promise<ChallengeContext> {
  const token = text(input.token, 100, 'Link');
  if (!/^[\w-]{43}$/.test(token)) {
    fail('This link is invalid or has expired.', 410);
  }
  const challenge = await findActiveChallenge(env, token);
  if (!challenge) {
    fail('This link is invalid or has expired.', 410);
  }
  const existing = await findEmailAccount(env, challenge.email);
  if (challenge.purpose !== 'register') {
    const userExists = challenge.user_id ? await accountExists(env, challenge.user_id) : false;
    if (!userExists) {
      fail('This link is invalid or has expired.', 410);
    }
  }
  if (
    (challenge.purpose === 'verify' || challenge.purpose === 'reset') &&
    (!existing || !challenge.user_id || existing.user_id !== challenge.user_id)
  ) {
    fail('This link is invalid or has expired.', 410);
  }
  let currentEmail: EmailAccount | null = null;
  if (challenge.purpose === 'change_email') {
    currentEmail = challenge.user_id
      ? await findAccountEmailByUserId(env, challenge.user_id)
      : null;
    if (!currentEmail || !currentEmail.verified_at || currentEmail.email === challenge.email) {
      fail('This link is invalid or has expired.', 410);
    }
    if (existing) {
      fail('This email is already linked. Sign in instead.', 409);
    }
  }
  const isModernChangeEmail =
    challenge.purpose === 'change_email' && currentEmail?.password_scheme !== 'legacy-scrypt';
  const verifyPassword =
    challenge.purpose === 'verify' && existing?.password_scheme === 'pbkdf2-hmac-v1';
  const requiresPassword = !isModernChangeEmail;
  const settingPassword = requiresPassword && !verifyPassword;
  const salt = isModernChangeEmail
    ? ''
    : verifyPassword && existing
      ? existing.salt
      : challenge.password_salt;
  if (requiresPassword && !salt) {
    fail('This link is invalid or has expired. Request a new link.', 410);
  }
  return {
    challenge,
    existing,
    currentEmail,
    verifyPassword,
    settingPassword,
    requiresPassword,
    salt,
  };
}

function verifyExistingPasswordProof(context: ChallengeContext, digest: string): void {
  if (!context.verifyPassword) {
    return;
  }
  const account = context.existing;
  const matches =
    account &&
    account.user_id === context.challenge.user_id &&
    sameSecret(digest, account.password_hash);
  if (!matches) {
    fail('Email or password is incorrect.', 401);
  }
}

// Legacy linked accounts must prove Telegram ownership too: email-only recovery must
// not leave an attacker who preclaimed the address attached through Telegram.
async function enforceLegacyTelegramGuard(
  request: Request,
  env: Env,
  existing: EmailAccount | null,
): Promise<void> {
  if (existing?.password_scheme !== 'legacy-scrypt') {
    return;
  }
  const linked = await hasLinkedTelegram(env, existing.user_id);
  if (!linked) {
    return;
  }
  const session = await browserSession(request, env);
  if (!isRecentSession(session, existing.user_id, 'telegram')) {
    fail('Sign in with Telegram again before updating this legacy account.', 401);
  }
}

async function enforceAttachmentGuard(
  request: Request,
  env: Env,
  challenge: Challenge,
): Promise<Session | null> {
  if (challenge.purpose !== 'attach' && challenge.purpose !== 'change_email') {
    return null;
  }
  const session = await browserSession(request, env);
  if (!session || !isRecentSession(session, challenge.user_id)) {
    fail('Sign in again before changing linked accounts.', 401);
  }
  return session;
}

function buildCompletionStatements(
  env: Env,
  context: ChallengeContext,
  userId: string,
  digest: string | null,
  now: number,
): D1PreparedStatement[] {
  const { challenge, existing, currentEmail, verifyPassword, settingPassword, salt } = context;
  if (challenge.purpose === 'change_email') {
    if (!currentEmail || currentEmail.user_id !== userId || !currentEmail.verified_at) {
      fail('This link is invalid or has expired.', 410);
    }
    const preservePassword = !settingPassword;
    const targetDigest = preservePassword ? currentEmail.password_hash : digest;
    const targetSalt = preservePassword ? currentEmail.salt : salt;
    if (!targetDigest || !targetSalt) {
      fail('This link is invalid or has expired.', 410);
    }
    return [
      ...changeEmailStatements(
        env,
        challenge,
        currentEmail,
        userId,
        targetDigest,
        targetSalt,
        now,
        preservePassword,
      ),
      consumeOwnedChallengeStatement(env, challenge, userId, targetDigest, targetSalt, now),
    ];
  }
  if (!digest) {
    fail('This link is invalid or has expired.', 410);
  }
  if (challenge.purpose === 'register') {
    return [
      ...registrationStatements(env, challenge, userId, digest, salt, now),
      consumeChallengeStatement(env, challenge.hash, now),
    ];
  }
  if (challenge.purpose === 'attach') {
    return [
      ...attachmentStatements(env, challenge, userId, digest, salt, now),
      consumeOwnedChallengeStatement(env, challenge, userId, digest, salt, now),
    ];
  }
  if (!existing || existing.user_id !== userId) {
    fail('This link is invalid or has expired.', 410);
  }
  const updates = verifyPassword
    ? verificationStatements(env, challenge, userId, digest, salt, now)
    : recoveryStatements(env, challenge, userId, digest, salt, now, challenge.purpose === 'verify');
  return [...updates, consumeOwnedChallengeStatement(env, challenge, userId, digest, salt, now)];
}

export async function inspectEmailChallenge(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const { challenge, salt, settingPassword, requiresPassword } = await loadChallengeContext(
    env,
    input,
  );
  return json({
    purpose: challenge.purpose,
    language: challenge.language,
    salt,
    settingPassword,
    requiresPassword,
    ...(challenge.purpose === 'change_email' ? { email: challenge.email } : {}),
  });
}

export async function completeEmailChallenge(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const context = await loadChallengeContext(env, input);
  await enforceAuthLoginLimits(request, env, context.challenge.email);
  const callerSession = await enforceAttachmentGuard(request, env, context.challenge);
  if (context.challenge.purpose === 'change_email' && context.currentEmail) {
    await enforceAuthLoginLimits(request, env, context.currentEmail.email);
  }
  let digest: string | null = null;
  if (context.requiresPassword) {
    const proof = clientProof(input.clientHash);
    digest = await wrapClientHash(env, proof);
    verifyExistingPasswordProof(context, digest);
  }
  const guardAccount =
    context.challenge.purpose === 'change_email' ? context.currentEmail : context.existing;
  await enforceLegacyTelegramGuard(request, env, guardAccount);
  const userId = context.challenge.user_id || `acct_${crypto.randomUUID()}`;
  const statements = buildCompletionStatements(env, context, userId, digest, timestamp());
  await completeChallengeBatch(env, statements);
  if (context.challenge.purpose === 'change_email') {
    const preserveSessionAuth = !context.requiresPassword && callerSession !== null;
    const method = preserveSessionAuth ? callerSession.auth_method || 'email' : 'email';
    const approvedAt = preserveSessionAuth ? (callerSession.approved_at ?? undefined) : undefined;
    return signIn(request, env, userId, method, {
      approvedAt,
      revokeOtherSessions: true,
    });
  }
  return signIn(request, env, userId);
}

export async function sendRegistrationOrVerification(
  request: Request,
  env: Env,
): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email);
  const language = languageCode(input.language);
  await enforceMailSendLimits(request, env, email);
  const existing = await findEmailAccount(env, email);
  if (!existing) {
    await deliver(request, env, email, 'register', language, null);
  } else if (!existing.verified_at) {
    const userExists = await accountExists(env, existing.user_id);
    if (userExists) {
      await deliver(request, env, email, 'verify', language, existing.user_id);
    }
  }
  return json({ status: 'check_email' }, 202);
}

export async function sendPasswordReset(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email);
  const language = languageCode(input.language);
  // Apply identical send limits before account lookup so unknown addresses share the same quota.
  await enforceMailSendLimits(request, env, email);
  const existing = await findEmailAccount(env, email);
  if (existing) {
    const userExists = await accountExists(env, existing.user_id);
    if (userExists) {
      await deliver(request, env, email, 'reset', language, existing.user_id);
    }
  }
  return json({ status: 'check_email' }, 202);
}

export async function readPasswordInit(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email);
  const existing = await findEmailAccount(env, email);
  const salt =
    existing?.password_scheme === 'pbkdf2-hmac-v1' ? existing.salt : await decoySalt(env, email);
  return json({ salt });
}

export async function loginWithEmail(request: Request, env: Env): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email);
  await enforceAuthLoginLimits(request, env, email);
  const existing = await findEmailAccount(env, email);
  const digest = await wrapClientHash(env, clientProof(input.clientHash));
  if (
    !existing ||
    existing.password_scheme !== 'pbkdf2-hmac-v1' ||
    !sameSecret(digest, existing.password_hash)
  ) {
    fail('Email or password is incorrect.', 401);
  }
  if (!existing.verified_at) {
    return json({ status: 'verification_required' }, 403);
  }
  return signIn(request, env, existing.user_id);
}

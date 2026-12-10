import {
  deleteAccountRequestSchema,
  emailChangeRequestSchema,
  isValidAccountDeleteConfirmation,
} from '../../../shared/account-api.js';
import { telegramAuthUrl } from '../../../shared/config.js';
import { fail } from '../../../shared/errors.js';
import { parse } from '../../../shared/schemas.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import { randomSecret } from '../../core/passwords.js';
import type { Env, Session, User } from '../../core/types.js';
import {
  deleteAccountEmail,
  deleteTelegramLink,
  findTelegramIdForUser,
  hasAccountEmail,
  hasVerifiedEmail,
  isEmailTaken,
} from '../../models/linking.js';
import {
  findLinkSessionStatus,
  insertPendingLinkSession,
  PENDING_SECONDS,
  pruneExpiredSessions,
} from '../../models/sessions.js';
import { deleteAccount, languageCode, profileForUser } from '../../models/users.js';
import {
  deliver,
  emailValue,
  findAccountEmailByUserId,
} from '../../use-cases/auth/email-challenges.js';
import { enforceEmailAttachLimits } from '../middlewares/rate-limit.js';
import { sessionCookie } from '../middlewares/session.js';
import { isRecentSession } from '../../core/session.js';
import { json, readBody } from '../responses.js';

function requireRecentAccountSession(
  session: Session,
  userId: string,
  message = 'Sign in again before changing linked accounts.',
): void {
  if (!isRecentSession(session, userId)) {
    fail(message, 401);
  }
}

export async function startEmailAttachment(
  request: Request,
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  requireRecentAccountSession(session, user.id);
  const input = await readBody(request);
  const email = emailValue(input.email);
  const alreadyLinked = await hasAccountEmail(env, user.id);
  if (alreadyLinked) {
    fail('An email is already linked. Sign in with that email instead.', 409);
  }
  await enforceEmailAttachLimits(request, env, user.id, email);
  const taken = await isEmailTaken(env, email);
  if (!taken) {
    await deliver(request, env, email, 'attach', languageCode(input.language), user.id);
  }
  return json({ status: 'check_email' }, 202);
}

export async function startTelegramLink(
  request: Request,
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  requireRecentAccountSession(session, user.id);
  if (!env.TELEGRAM_BOT_USERNAME || !env.TELEGRAM_BOT_TOKEN) {
    fail('Telegram is not configured.', 503);
  }
  const profile = await profileForUser(env, user);
  const challenge = randomSecret();
  const now = timestamp();
  const url = new URL(request.url);
  await pruneExpiredSessions(env, now);
  await insertPendingLinkSession(env, {
    cookieHash: await hash(randomSecret()),
    requestHash: await hash(challenge),
    now,
    metadata: JSON.stringify({
      host: url.host,
      uiLanguage: profile.language,
      targetEmail: profile.email || '',
    }),
    targetUserId: user.id,
  });
  return json({
    challenge,
    botUrl: telegramAuthUrl(env.TELEGRAM_BOT_USERNAME, challenge),
    expiresAt: (now + PENDING_SECONDS) * 1000,
  });
}

export async function readTelegramLinkStatus(
  request: Request,
  env: Env,
  userId: string,
): Promise<Response> {
  const challenge = new URL(request.url).searchParams.get('challenge') || '';
  const requestHash = await hash(challenge);
  const link = await findLinkSessionStatus(env, requestHash, userId);
  const expired = !link || (link.status === 'pending' && link.pending_until <= timestamp());
  const status = expired ? 'expired' : link.status;
  return json({ status });
}

export async function disconnectTelegram(
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  requireRecentAccountSession(session, user.id);
  const verified = await hasVerifiedEmail(env, user.id);
  if (!verified) {
    fail('Verify an email before disconnecting Telegram.');
  }
  const unlinked = await deleteTelegramLink(env, user.id);
  if (!unlinked) {
    fail('Verify an email before disconnecting Telegram.', 409);
  }
  return json(await profileForUser(env, user));
}

export async function removeEmail(env: Env, user: User, session: Session): Promise<Response> {
  requireRecentAccountSession(session, user.id);
  const telegramId = await findTelegramIdForUser(env, user.id);
  if (!telegramId) {
    fail('Link Telegram before removing your email.', 409);
  }
  const removed = await deleteAccountEmail(env, user.id, session.cookie_hash);
  if (!removed) {
    fail('Link Telegram before removing your email.', 409);
  }
  return json(await profileForUser(env, user));
}

export async function startEmailChange(
  request: Request,
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  requireRecentAccountSession(session, user.id);
  const input = parse(emailChangeRequestSchema, await readBody(request));
  const email = emailValue(input.email);
  const current = await findAccountEmailByUserId(env, user.id);
  if (!current || !current.verified_at) {
    fail('Verify an email before changing it.', 409);
  }
  if (current.email === email) {
    fail('Enter a different email address.');
  }
  await enforceEmailAttachLimits(request, env, user.id, email);
  const taken = await isEmailTaken(env, email);
  if (!taken) {
    await deliver(
      request,
      env,
      email,
      'change_email',
      languageCode(input.language ?? user.language),
      user.id,
    );
  }
  return json({ status: 'check_email' }, 202);
}

export async function deleteCurrentAccount(
  request: Request,
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  requireRecentAccountSession(session, user.id, 'Sign in again before deleting your account.');
  const input = parse(deleteAccountRequestSchema, await readBody(request));
  if (!isValidAccountDeleteConfirmation(input.confirmation)) {
    fail('Type the confirmation phrase to delete your account.');
  }
  await deleteAccount(env, user.id);
  return json({ ok: true }, 200, {
    'Set-Cookie': sessionCookie(request, '', 0),
  });
}

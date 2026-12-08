import { telegramAuthUrl } from '../../../shared/config.js';
import { fail } from '../../../shared/errors.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import { randomSecret } from '../../core/passwords.js';
import type { Env, Session, User } from '../../core/types.js';
import {
  deleteTelegramLink,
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
import { languageCode, profileForUser } from '../../models/users.js';
import { deliver, emailValue } from '../../use-cases/auth/email-challenges.js';
import { enforceEmailAttachLimits } from '../middlewares/rate-limit.js';
import { isRecentSession } from '../../core/session.js';
import { json, readBody } from '../responses.js';

function requireRecentAccountSession(session: Session, userId: string): void {
  if (!isRecentSession(session, userId)) {
    fail('Sign in again before changing linked accounts.', 401);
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
  await deleteTelegramLink(env, user.id);
  return json(await profileForUser(env, user));
}

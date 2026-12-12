import {
  deleteAccountRequestSchema,
  emailChangeRequestSchema,
  isValidAccountDeleteConfirmation,
} from '../../../shared/account-api.js';
import { telegramAuthUrl } from '../../../shared/config.js';
import { failCode, fail, HttpError } from '../../../shared/errors.js';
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
} from '../../models/linking.js';
import {
  findLinkSessionStatus,
  insertPendingLinkSession,
  PENDING_SECONDS,
  pruneExpiredSessions,
} from '../../models/sessions.js';
import { refundApprovedAttempt } from '../../models/identity-approvals.js';
import { deleteAccount, languageCode, profileForUser } from '../../models/users.js';
import { emailValue, findAccountEmailByUserId } from '../../use-cases/auth/email-challenges.js';
import { enforceEmailAttachLimits } from '../middlewares/rate-limit.js';
import { sessionCookie } from '../middlewares/session.js';
import { beginTelegramProof, requireEmailApproval } from './reauth.js';
import { requestMetadata } from './telegram.js';
import {
  queueMail,
  dispatchNotice,
  enqueueApprovedChange,
} from '../../use-cases/auth/mail-queue.js';
import { json, readBody } from '../responses.js';

export async function startEmailAttachment(
  request: Request,
  env: Env,
  user: User,
): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email, env);
  const alreadyLinked = await hasAccountEmail(env, user.id);
  if (alreadyLinked) {
    failCode('EMAIL_LINKED', 409);
  }
  await enforceEmailAttachLimits(request, env, user.id, email);
  await queueMail(env, {
    kind: 'attach',
    email,
    language: languageCode(input.language),
    user_id: user.id,
  });
  return json({ status: 'check_email' }, 202);
}

export async function startTelegramLink(request: Request, env: Env, user: User): Promise<Response> {
  if (!env.TELEGRAM_BOT_USERNAME || !env.TELEGRAM_BOT_TOKEN) {
    failCode('TELEGRAM_UNAVAILABLE', 503);
  }
  const profile = await profileForUser(env, user);
  const challenge = randomSecret();
  const now = timestamp();

  await pruneExpiredSessions(env, now);
  await insertPendingLinkSession(env, {
    cookieHash: await hash(randomSecret()),
    requestHash: await hash(challenge),
    now,
    metadata: JSON.stringify({
      ...requestMetadata(request, { language: profile.language }),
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
  request: Request,
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  const verified = await hasVerifiedEmail(env, user.id);
  if (!verified) {
    failCode('EMAIL_REQUIRED');
  }
  const challenge = request.headers.get('Daymerit-Approval');
  if (!challenge) {
    return beginTelegramProof(request, env, user, session, 'unlink');
  }
  const unlinked = await deleteTelegramLink(
    env,
    user.id,
    session.cookie_hash,
    await hash(challenge),
  );
  if (!unlinked) {
    const stillVerified = await hasVerifiedEmail(env, user.id);
    if (!stillVerified) {
      failCode('EMAIL_REQUIRED', 409);
    }
    failCode('APPROVAL_EXPIRED', 410);
  }
  return json(await profileForUser(env, user));
}

export async function removeEmail(
  request: Request,
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  const telegramId = await findTelegramIdForUser(env, user.id);
  if (!telegramId) {
    failCode('TELEGRAM_MISSING', 409);
  }
  const current = await findAccountEmailByUserId(env, user.id);
  if (!current) {
    fail('Email is not linked.', 409);
  }
  const approval = await requireEmailApproval(request, env, user, session, current.email, null);
  if (approval instanceof Response) {
    return approval;
  }
  const noticeId = crypto.randomUUID();
  const removed = await deleteAccountEmail(env, user.id, session.cookie_hash, {
    email: current.email,
    noticeId,
    challenge: approval.challenge,
  });
  if (!removed) {
    const linked = await findTelegramIdForUser(env, user.id);
    if (!linked) {
      failCode('TELEGRAM_MISSING', 409);
    }
    failCode('APPROVAL_EXPIRED', 410);
  }
  await dispatchNotice(env, noticeId);
  return json(await profileForUser(env, user));
}

export async function startEmailChange(
  request: Request,
  env: Env,
  user: User,
  session: Session,
): Promise<Response> {
  const input = parse(emailChangeRequestSchema, await readBody(request));
  const email = emailValue(input.email, env);
  const current = await findAccountEmailByUserId(env, user.id);
  if (!current || !current.verified_at) {
    failCode('EMAIL_CHANGE_UNVERIFIED', 409);
  }
  if (current.email === email) {
    failCode('EMAIL_UNCHANGED');
  }

  const approval = await requireEmailApproval(request, env, user, session, current.email, email);
  if (approval instanceof Response) {
    return approval;
  }
  try {
    await enforceEmailAttachLimits(request, env, user.id, email);
  } catch (error) {
    if (error instanceof HttpError && error.status === 429) {
      await refundApprovedAttempt(env, approval.challenge, session.cookie_hash);
    }
    throw error;
  }
  await enqueueApprovedChange(env, {
    challenge: approval.challenge,
    cookieHash: session.cookie_hash,
    userId: user.id,
    email,
    source: current.email,
    language: languageCode(input.language ?? user.language),
  });
  return json({ status: 'check_email' }, 202);
}

export async function deleteCurrentAccount(
  request: Request,
  env: Env,
  user: User,
): Promise<Response> {
  const input = parse(deleteAccountRequestSchema, await readBody(request));
  if (!isValidAccountDeleteConfirmation(input.confirmation)) {
    failCode('DELETE_CONFIRMATION_REQUIRED');
  }
  const noticeId = crypto.randomUUID();
  await deleteAccount(env, user.id, noticeId);
  await dispatchNotice(env, noticeId);
  return json({ ok: true }, 200, {
    'Set-Cookie': sessionCookie(request, '', 0),
  });
}

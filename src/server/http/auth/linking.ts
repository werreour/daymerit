import { hasOtherLogin } from '../../models/other-login.js';
import { normalizeLanguage } from '../../../shared/i18n/languages.js';
import { confirmAccountDeletion } from '../../use-cases/auth/mail.js';
import { messengerRequest } from './messenger-request.js';
import {
  deleteAccountRequestSchema,
  emailChangeRequestSchema,
  pendingChangeRequestSchema,
  isValidAccountDeleteConfirmation,
} from '../../../shared/account-api.js';
import type { Messenger } from '../../core/messenger.js';
import { failCode, HttpError } from '../../../shared/errors.js';
import { parse } from '../../../shared/schemas.js';
import { hash } from '../../core/crypto.js';
import type { Env, Session, User } from '../../core/types.js';
import {
  deleteAccountEmail,
  deleteMessengerLink,
  findTelegramIdForUser,
  hasAccountEmail,
} from '../../models/linking.js';
import { PENDING_MS } from '../../models/sessions.js';
import { findLinkSessionStatus, insertPendingLinkSession } from '../../models/auth-requests.js';
import { pendingEmailChange, refundApprovedAttempt } from '../../models/identity-approvals.js';
import { deleteAccount, profileForUser, profileEmail } from '../../models/users.js';
import { emailValue, findAccountEmailByUserId } from '../../use-cases/auth/email-challenges.js';
import { enforceEmailAttachLimits } from '../middlewares/rate-limit.js';
import { sessionHeaders } from '../middlewares/session.js';
import { beginUnlinkProof, requireEmailApproval, linkedMessenger } from './reauth.js';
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
  replayScope: string,
): Promise<Response> {
  const input = await readBody(request);
  const email = emailValue(input.email, env);
  const alreadyLinked = await hasAccountEmail(env, user.id);
  if (alreadyLinked) {
    failCode('EMAIL_LINKED', 409);
  }
  await enforceEmailAttachLimits(request, env, user.id, email, replayScope);
  await queueMail(env, {
    kind: 'attach',
    email,
    language: normalizeLanguage(input.language),
    user_id: user.id,
  });
  return json({ status: 'check_email' }, 202);
}

export async function startTelegramLink(
  request: Request,
  env: Env,
  user: User,
  sessionHash: string,
  channel: Messenger = 'telegram',
): Promise<Response> {
  if (channel === 'telegram' && (!env.TELEGRAM_BOT_USERNAME || !env.TELEGRAM_BOT_TOKEN)) {
    failCode('TELEGRAM_UNAVAILABLE', 503);
  }
  const email = await profileEmail(env, user.id);
  const { challenge, botUrl } = await messengerRequest(request, env, channel, user.language);
  const now = Date.now();

  await insertPendingLinkSession(env, {
    sessionHash,
    requestHash: await hash(challenge),
    now,
    metadata: JSON.stringify({
      ...requestMetadata(request, { language: user.language }),
      targetEmail: email?.email ?? '',
    }),
    targetUserId: user.id,
    channel,
  });
  return json({
    challenge,
    botUrl,
    expiresAt: now + PENDING_MS,
  });
}

export async function readTelegramLinkStatus(
  request: Request,
  env: Env,
  userId: string,
  channel: Messenger = 'telegram',
): Promise<Response> {
  const challenge = new URL(request.url).searchParams.get('challenge') || '';
  const requestHash = await hash(challenge);
  const link = await findLinkSessionStatus(env, requestHash, userId, channel);
  const expired = !link || (link.status === 'pending' && link.pending_until <= Date.now());
  const status = expired ? 'expired' : link.status;
  if (channel === 'discord' && status === 'denied' && link?.calendarConflict === 1) {
    failCode('DISCORD_CALENDAR_CONFLICT', 409);
  }
  return json({
    status,
    ...(channel === 'discord' && status === 'pending' && link?.choice
      ? { reviewInChat: true }
      : {}),
  });
}

export async function disconnectTelegram(
  request: Request,
  env: Env,
  user: User,
  session: Session,
  channel: Messenger = 'telegram',
): Promise<Response> {
  // Keep the existing per-channel error codes for cached clients.
  const missingFallback = {
    telegram: 'EMAIL_REQUIRED',
    discord: 'DISCORD_EMAIL_REQUIRED',
    whatsapp: 'WHATSAPP_EMAIL_REQUIRED',
  } as const;
  const fallback = await hasOtherLogin(env, user.id, channel);
  if (!fallback) {
    failCode(missingFallback[channel]);
  }
  const challenge = request.headers.get('Daymerit-Approval');
  if (!challenge) {
    return beginUnlinkProof(request, env, user, session, channel);
  }
  const unlinked = await deleteMessengerLink(
    env,
    user.id,
    session.cookie_hash,
    await hash(challenge),
    channel,
  );
  if (!unlinked) {
    const stillHasFallback = await hasOtherLogin(env, user.id, channel);
    if (!stillHasFallback) {
      failCode(missingFallback[channel], 409);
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
  const fallback = await linkedMessenger(env, user, session);
  if (!fallback) {
    failCode('TELEGRAM_MISSING', 409);
  }
  const { channel } = fallback;
  const current = await findAccountEmailByUserId(env, user.id);
  if (!current) {
    failCode('EMAIL_MISSING', 409);
  }
  const approval = await requireEmailApproval(request, env, user, session, current.email, null);
  if (approval instanceof Response) {
    return approval;
  }
  const noticeId = crypto.randomUUID();
  const removed = await deleteAccountEmail(
    env,
    user.id,
    session.cookie_hash,
    {
      email: current.email,
      noticeId,
      challenge: approval.challenge,
    },
    fallback,
  );
  if (!removed) {
    const linked = await findTelegramIdForUser(env, user.id, channel);
    if (linked !== fallback.identity) {
      failCode('TELEGRAM_MISSING', 409);
    }
    failCode('APPROVAL_EXPIRED', 410);
  }
  await dispatchNotice(env, noticeId);
  return json(await profileForUser(env, user));
}

// Inspect only. Opening a link must not consume an attempt or send a message.
export async function inspectEmailChange(request: Request, env: Env, session: Session) {
  const { challenge } = parse(pendingChangeRequestSchema, await readBody(request));
  const pending = await pendingEmailChange(env, challenge, session.user_id, session.cookie_hash);
  if (!pending?.target) {
    failCode('APPROVAL_EXPIRED', 410);
  }
  return json(pending);
}

export async function startEmailChange(
  request: Request,
  env: Env,
  user: User,
  session: Session,
  replayScope: string,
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
    await enforceEmailAttachLimits(request, env, user.id, email, replayScope);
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
    language: normalizeLanguage(input.language ?? user.language),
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
  const recipient = await deleteAccount(env, user.id);
  await confirmAccountDeletion(request, env, recipient);
  return json({ ok: true }, 200, sessionHeaders(request, env, '', 0));
}

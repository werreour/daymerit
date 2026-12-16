import { messengerRequest } from './discord.js';
import {
  insertTelegramProof,
  readTelegramProof,
  renewPasswordSession,
  insertEmailApproval,
  reserveApprovalAttempt,
} from '../../models/identity-approvals.js';
import { z } from 'zod';
import { parse } from '../../../shared/schemas.js';
import { whatsappConfig, discordConfig, type Messenger } from '../../core/messenger.js';
import { fail, failCode } from '../../../shared/errors.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { clientProof, mailSecret, randomSecret, wrapClientHash } from '../../core/passwords.js';
import { allowPreviewEmail, allowPreviewTelegram } from '../../core/preview.js';
import type { Env, Session, User } from '../../core/types.js';
import { findTelegramIdForUser } from '../../models/linking.js';
import { PENDING_SECONDS } from '../../models/sessions.js';
import { findAccountEmailByUserId } from '../../use-cases/auth/email-challenges.js';
import { queueMail } from '../../use-cases/auth/mail-queue.js';
import { enforceAuthLoginLimits, enforceMailSendLimits } from '../middlewares/rate-limit.js';
import { json, readBody } from '../responses.js';
import { requestMetadata } from './telegram.js';

export async function beginTelegramProof(
  request: Request,
  env: Env,
  user: User,
  session: Session,
  purpose: 'reauth' | 'unlink',
  channel: Messenger = 'telegram',
) {
  const identity = await findTelegramIdForUser(env, user.id, channel);
  if (
    !identity ||
    (channel === 'discord'
      ? !discordConfig(env)
      : channel === 'whatsapp'
        ? !whatsappConfig(env)
        : !allowPreviewTelegram(env, identity) ||
          !env.TELEGRAM_BOT_USERNAME ||
          !env.TELEGRAM_BOT_TOKEN)
  ) {
    if (channel === 'whatsapp') {
      fail('WhatsApp is not configured.', 409);
    }
    if (channel === 'discord') {
      fail('Discord is not configured.', 409);
    }
    failCode('TELEGRAM_UNAVAILABLE', 409);
  }
  const now = timestamp();
  const expires = now + PENDING_SECONDS;
  const { challenge, botUrl } = await messengerRequest(request, env, channel, user.language);
  await insertTelegramProof(env, {
    cookie_hash: await hash(randomSecret()),
    request_hash: await hash(challenge),
    pending_until: expires,
    expires_at: expires,
    created_at: now,
    metadata: JSON.stringify({
      ...requestMetadata(request, { language: user.language }),
      session: session.cookie_hash,
    }),
    purpose,
    target_user_id: user.id,
    telegram_user_id: identity,
    auth_method: channel,
  });
  return json(
    {
      status: 'approval_required',
      channel,
      challenge,
      account: user.id,
      botUrl,
      expiresAt: expires * 1000,
    },
    202,
  );
}

export async function readProofStatus(request: Request, env: Env, user: User, session: Session) {
  const challenge = new URL(request.url).searchParams.get('challenge');
  if (!challenge || !/^[\w-]{43}$/.test(challenge)) {
    failCode('INVALID_LINK', 410);
  }
  const row = await readTelegramProof(env, await hash(challenge), user.id, session.cookie_hash);
  return json({ status: row?.status ?? 'expired' });
}

export async function linkedMessenger(env: Env, user: User, session: Session) {
  const preferred = session.auth_method;
  const order: Messenger[] = ['telegram', 'whatsapp', 'discord'];
  if (preferred === 'discord' || preferred === 'whatsapp') {
    order.unshift(preferred);
  }
  for (const channel of new Set(order)) {
    const configured =
      channel === 'discord'
        ? discordConfig(env)
        : channel === 'whatsapp'
          ? whatsappConfig(env)
          : env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_BOT_USERNAME;
    if (!configured) {
      continue;
    }
    const identity = await findTelegramIdForUser(env, user.id, channel);
    if (identity && (channel !== 'telegram' || allowPreviewTelegram(env, identity))) {
      return channel;
    }
  }
  return null;
}
const renewal = z.strictObject({
  method: z.enum(['default', 'telegram']).optional(),
  clientHash: z.string().optional(),
});

export async function renewSession(request: Request, env: Env, user: User, session: Session) {
  const input = parse(renewal, await readBody(request));
  const credentials = await findAccountEmailByUserId(env, user.id);
  if (
    input.method === 'telegram' ||
    credentials?.password_scheme !== 'pbkdf2-hmac-v1' ||
    !credentials.verified_at
  ) {
    const channel =
      input.method === 'telegram' ? 'telegram' : await linkedMessenger(env, user, session);
    if (!channel) {
      fail('Sign in again before changing linked accounts.', 409);
    }
    return beginTelegramProof(request, env, user, session, 'reauth', channel);
  }
  if (!allowPreviewEmail(env, credentials.email)) {
    failCode('ACCOUNT_UNAVAILABLE', 403);
  }
  if (input.clientHash === undefined) {
    return json(
      {
        status: 'approval_required',
        channel: 'password',
        salt: credentials.salt,
        account: user.id,
      },
      202,
    );
  }
  await enforceAuthLoginLimits(request, env, credentials.email);
  const digest = await wrapClientHash(env, clientProof(input.clientHash));
  if (!sameSecret(digest, credentials.password_hash)) {
    failCode('INVALID_CREDENTIALS', 401);
  }
  const renewed = await renewPasswordSession(
    env,
    user.id,
    session.cookie_hash,
    digest,
    credentials.salt,
  );
  if (!renewed) {
    failCode('ACCOUNT_CHANGED', 409);
  }
  return json({ status: 'approved' });
}

export async function requireEmailApproval(
  request: Request,
  env: Env,
  user: User,
  session: Session,
  email: string,
  target: string | null,
): Promise<Response | { challenge: string }> {
  if (!allowPreviewEmail(env, email)) {
    failCode('ACCOUNT_UNAVAILABLE', 403);
  }
  const now = timestamp();
  const challenge = request.headers.get('Daymerit-Approval');
  if (!challenge) {
    await enforceMailSendLimits(request, env, email);
    const id = crypto.randomUUID();
    const expires = now + PENDING_SECONDS;
    await insertEmailApproval(env, {
      id,
      user_id: user.id,
      cookie_hash: session.cookie_hash,
      email,
      target,
      expires_at: expires,
    });
    await queueMail(env, {
      id,
      kind: target ? 'approve_change' : 'approve_removal',
      user_id: user.id,
      email,
      language: user.language,
      source_email: target,
    });
    return json(
      {
        status: 'approval_required',
        channel: 'email',
        challenge: id,
        account: user.id,
        expiresAt: expires * 1000,
      },
      202,
    );
  }
  if (!z.string().uuid().safeParse(challenge).success) {
    failCode('INVALID_LINK', 410);
  }
  const attempts = await reserveApprovalAttempt(env, {
    challenge,
    cookieHash: session.cookie_hash,
    userId: user.id,
    email,
    target,
  });
  if (!attempts) {
    failCode('APPROVAL_EXPIRED', 410);
  }
  const proof = request.headers.get('Daymerit-Code')?.toLowerCase() ?? '';
  const code = await mailSecret(env, challenge, 'approval');
  if (!sameSecret(code, proof)) {
    if (attempts < 5) {
      failCode('INVALID_APPROVAL_CODE');
    }
    failCode('APPROVAL_EXPIRED', 410);
  }
  return { challenge };
}

import { messengerRequest } from './messenger-request.js';
import {
  insertTelegramProof,
  APPROVAL_ATTEMPTS,
  readTelegramProof,
  renewPasswordSession,
  insertEmailApproval,
  reserveApprovalAttempt,
} from '../../models/identity-approvals.js';
import { z } from 'zod';
import { parse } from '../../../shared/schemas.js';
import {
  whatsappConfig,
  discordConfig,
  previewSignInIds,
  type Messenger,
} from '../../core/messenger.js';
import { failCode } from '../../../shared/errors.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { clientProof, mailSecret, wrapClientHash } from '../../core/passwords.js';
import { allowPreviewEmail, allowPreviewTelegram } from '../../core/preview.js';
import type { Env, Session, User } from '../../core/types.js';
import { findTelegramIdForUser } from '../../models/linking.js';
import { PENDING_MS } from '../../models/sessions.js';
import { findAccountEmailByUserId } from '../../use-cases/auth/email-challenges.js';
import { queueMail } from '../../use-cases/auth/mail-queue.js';
import { enforceAuthLoginLimits, enforceMailSendLimits } from '../middlewares/rate-limit.js';
import { json, readBody } from '../responses.js';
import { requestMetadata } from './telegram.js';

import { profileMessengers } from '../../models/users.js';

type LinkedMessenger = { channel: Messenger; identity: string };

function available(env: Env, channel: Messenger, identity: string) {
  if (channel === 'discord') {
    return Boolean(discordConfig(env));
  }
  if (channel === 'whatsapp') {
    return Boolean(whatsappConfig(env));
  }
  return Boolean(
    env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_BOT_USERNAME && allowPreviewTelegram(env, identity),
  );
}

export async function beginUnlinkProof(
  request: Request,
  env: Env,
  user: User,
  session: Session,
  channel: Messenger,
) {
  const identity = await findTelegramIdForUser(env, user.id, channel);
  if (!identity || !available(env, channel, identity)) {
    const missing = {
      telegram: 'TELEGRAM_UNAVAILABLE',
      whatsapp: 'WHATSAPP_UNAVAILABLE',
      discord: 'DISCORD_UNAVAILABLE',
    } as const;
    failCode(missing[channel], 409);
  }
  return beginMessengerProof(request, env, user, session, 'unlink', { channel, identity });
}

async function beginMessengerProof(
  request: Request,
  env: Env,
  user: User,
  session: Session,
  purpose: 'reauth' | 'unlink',
  { channel, identity }: LinkedMessenger,
) {
  const now = Date.now();
  const expires = now + PENDING_MS;
  const { challenge, botUrl } = await messengerRequest(request, env, channel, user.language);
  await insertTelegramProof(env, {
    session_hash: session.cookie_hash,
    request_hash: await hash(challenge),
    pending_until: expires,
    expires_at: expires,
    created_at: now,
    metadata: JSON.stringify({
      ...requestMetadata(request, { language: user.language }),
    }),
    purpose,
    target_user_id: user.id,
    sender_id: identity,
    provider: channel,
  });
  return json(
    {
      status: 'approval_required',
      channel,
      challenge,
      account: user.id,
      botUrl,
      expiresAt: expires,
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

export async function linkedMessenger(
  env: Env,
  user: Pick<User, 'id'>,
  session: Pick<Session, 'auth_method'>,
) {
  const links = await profileMessengers(env, user.id);
  const allowed = env.DEPLOY_ENV === 'preview' ? await previewSignInIds(env) : undefined;
  const preferred = session.auth_method;
  const order: Messenger[] = ['telegram', 'whatsapp', 'discord'];
  if (preferred === 'discord' || preferred === 'whatsapp') {
    order.unshift(preferred);
  }
  for (const channel of new Set(order)) {
    const identity = links.find((link) => link.provider === channel)?.provider_id;
    if (identity && (!allowed || allowed.includes(identity)) && available(env, channel, identity)) {
      return { channel, identity };
    }
  }
  return null;
}
const renewal = z.strictObject({
  clientHash: z.string().optional(),
});

export async function renewSession(request: Request, env: Env, user: User, session: Session) {
  const input = parse(renewal, await readBody(request));
  const credentials = await findAccountEmailByUserId(env, user.id);
  if (credentials?.password_scheme !== 'pbkdf2-hmac-v1' || !credentials.verified_at) {
    const link = await linkedMessenger(env, user, session);
    if (!link) {
      failCode('RECENT_AUTH_REQUIRED', 409);
    }
    return beginMessengerProof(request, env, user, session, 'reauth', link);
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
  const now = Date.now();
  const challenge = request.headers.get('Daymerit-Approval');
  if (!challenge) {
    await enforceMailSendLimits(request, env, email);
    const id = crypto.randomUUID();
    const expires = now + PENDING_MS;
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
        ...(target ? { change: true } : {}),
        challenge: id,
        account: user.id,
        expiresAt: expires,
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
  const purpose = target && proof.length === 43 ? 'change' : 'approval';
  const expected = await mailSecret(env, challenge, purpose);
  if (!sameSecret(expected, proof)) {
    if (attempts < APPROVAL_ATTEMPTS) {
      failCode('INVALID_APPROVAL_CODE');
    }
    failCode('APPROVAL_EXPIRED', 410);
  }
  return { challenge };
}

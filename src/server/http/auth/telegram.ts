import { messengerRequest } from './discord.js';
import { finishTelegramLogin } from '../../use-cases/auth/telegram-approval.js';
import { visitDigest } from '../../models/campaign.js';
import {
  messengerUrl,
  whatsappConfig,
  discordConfig,
  type Messenger,
} from '../../core/messenger.js';
import { fail, HttpError } from '../../../shared/errors.js';
import { sliceSafe } from '../../../shared/text.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import { randomSecret } from '../../core/passwords.js';
import type { Env, Profile, Session } from '../../core/types.js';
import {
  cancelTelegramRegistration,
  createPendingLoginSession,
  deleteAllSessionsForUser,
  deleteSessionByCookieHash,
  PENDING_SECONDS,
  SESSION_SECONDS,
} from '../../models/sessions.js';
import { findUser, profileForUser } from '../../models/users.js';
import { browserSession, cookieValue, sessionCookie } from '../middlewares/session.js';
import { sessionStatus, sessionUserId } from '../../core/session.js';
import { json, readBody } from '../responses.js';

async function loadApprovedProfile(env: Env, session: Session | null): Promise<Profile | null> {
  const userId = sessionUserId(session);
  const user = userId ? await findUser(env, userId, session?.auth_method !== 'email') : null;
  return user ? profileForUser(env, user) : null;
}

function trimText(value: unknown, limit = 250): string {
  return typeof value === 'string' ? sliceSafe(value, limit) : '';
}

export function requestMetadata(request: Request, client: Record<string, unknown>) {
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf ?? {};
  const ua = trimText(request.headers.get('User-Agent'), 500);
  // Report only a coarse client family. Keep unrecognized agents unavailable.
  const browser = /Edg[A-Za-z]*\//.test(ua)
    ? 'Edge'
    : /Firefox|FxiOS/.test(ua)
      ? 'Firefox'
      : /OPR\//.test(ua)
        ? 'Opera'
        : /Chrome|CriOS/.test(ua)
          ? 'Chrome'
          : /Safari/.test(ua)
            ? 'Safari'
            : '';
  const os = /iPhone|iPad|iPod/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return {
    uiLanguage: trimText(client.language, 10),
    ip: trimText(request.headers.get('CF-Connecting-IP'), 100),
    country: trimText(cf.country),
    region: trimText(cf.region),
    city: trimText(cf.city),
    browser,
    os,
  };
}

async function agreementId(session: Session | null) {
  return session && sessionStatus(session) === 'agreement'
    ? hash(`agreement:${session.request_hash}`)
    : undefined;
}

export async function readAuthOptions(request: Request, env: Env): Promise<Response> {
  const session = await browserSession(request, env);
  return json({
    agreementId: await agreementId(session),
    email: true,
    telegram: Boolean(env.TELEGRAM_BOT_USERNAME && env.TELEGRAM_BOT_TOKEN),
    ...(discordConfig(env) ? { discord: true } : {}),
    whatsapp: Boolean(whatsappConfig(env)),
  });
}

export async function createLoginRequest(
  request: Request,
  env: Env,
  channel: Messenger = 'telegram',
): Promise<Response> {
  if (channel === 'discord' && !discordConfig(env)) {
    fail('Discord is not configured.', 503);
  }
  if (channel === 'whatsapp' && !whatsappConfig(env)) {
    fail('WhatsApp is not configured.', 503);
  }
  if (channel === 'telegram' && (!env.TELEGRAM_BOT_USERNAME || !env.TELEGRAM_BOT_TOKEN)) {
    fail('Telegram sign-in is not configured.', 503);
  }
  const client = await readBody(request);
  const existing = await browserSession(request, env);
  if (sessionStatus(existing) === 'approved') {
    const user = await loadApprovedProfile(env, existing);
    if (user) {
      return json({ status: 'approved', user });
    }
  }
  // Reuse an unclaimed pending browser request without rotating the browser cookie.
  if (
    channel !== 'discord' &&
    existing &&
    existing.auth_method === channel &&
    sessionStatus(existing) === 'pending' &&
    !existing.telegram_user_id
  ) {
    const challenge = (await hash(`login-request:${cookieValue(request)}`)).slice(0, 43);
    return json({
      status: 'pending',
      expiresAt: existing.pending_until * 1000,
      botUrl: messengerUrl(env, channel, challenge, client.language),
    });
  }
  const cookie = randomSecret();
  const discord =
    channel === 'discord'
      ? await messengerRequest(request, env, channel, client.language, cookie)
      : null;
  const challenge = discord?.challenge ?? (await hash(`login-request:${cookie}`)).slice(0, 43);
  const now = timestamp();
  const visit = await visitDigest(env, client.campaign);
  await createPendingLoginSession(
    env,
    {
      channel,
      cookieHash: await hash(cookie),
      requestHash: await hash(challenge),
      now,
      metadata: JSON.stringify({
        ...requestMetadata(request, client),
        ...(visit ? { visit } : {}),
      }),
    },
    { replaceCookieHash: existing?.cookie_hash },
  );
  return json(
    {
      status: 'pending',
      expiresAt: (now + PENDING_SECONDS) * 1000,
      botUrl:
        channel === 'discord'
          ? discord?.botUrl
          : messengerUrl(env, channel, challenge, client.language),
    },
    201,
    { 'Set-Cookie': sessionCookie(request, cookie, SESSION_SECONDS) },
  );
}

export async function submitTelegramAgreement(request: Request, env: Env) {
  const input = await readBody(request);
  if (input.termsAccepted !== true && input.cancel !== true) {
    fail('Agree to the Terms of use and Privacy notice to register.');
  }
  const session = await browserSession(request, env);
  const expected = await agreementId(session);
  if (!session || !expected || input.agreementId !== expected) {
    fail('This sign-in request has expired.', 409);
  }
  if (input.cancel === true) {
    await cancelTelegramRegistration(env, session);
    return json({ status: 'cancelled' });
  }
  try {
    await finishTelegramLogin(env, session);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      await cancelTelegramRegistration(env, session);
    }
    throw error;
  }
  return json({ status: 'approved' });
}

export async function readAuthStatus(request: Request, env: Env): Promise<Response> {
  const session = await browserSession(request, env);
  const status = sessionStatus(session);
  if (status === 'approved') {
    const user = await loadApprovedProfile(env, session);
    if (!user) {
      return json({ status: 'expired', expiresAt: null, user: null });
    }
    return json({
      status: 'approved',
      expiresAt: session ? session.pending_until * 1000 : null,
      user,
    });
  }
  return json({
    status,
    expiresAt: session ? session.pending_until * 1000 : null,
    user: null,
  });
}

export async function logoutSession(request: Request, env: Env): Promise<Response> {
  const session = await browserSession(request, env);
  if (session) {
    const userId = sessionStatus(session) === 'approved' ? sessionUserId(session) : null;
    if (userId) {
      await deleteAllSessionsForUser(env, userId, session.cookie_hash);
    } else {
      await deleteSessionByCookieHash(env, session.cookie_hash);
    }
  }
  return json({ ok: true }, 200, {
    'Set-Cookie': sessionCookie(request, '', 0),
  });
}

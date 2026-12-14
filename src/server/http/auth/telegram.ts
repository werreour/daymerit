import { visitDigest } from '../../models/campaign.js';
import { telegramAuthUrl } from '../../../shared/config.js';
import { fail } from '../../../shared/errors.js';
import { sliceSafe } from '../../../shared/text.js';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import { randomSecret } from '../../core/passwords.js';
import type { Env, Profile, Session } from '../../core/types.js';
import {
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
  const user = userId ? await findUser(env, userId) : null;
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

export function readAuthOptions(env: Env): Response {
  return json({
    email: true,
    telegram: Boolean(env.TELEGRAM_BOT_USERNAME && env.TELEGRAM_BOT_TOKEN),
    whatsapp: false,
  });
}

export async function createLoginRequest(request: Request, env: Env): Promise<Response> {
  if (!env.TELEGRAM_BOT_USERNAME || !env.TELEGRAM_BOT_TOKEN) {
    fail('Telegram sign-in is not configured.', 503);
  }
  const client = await readBody(request);
  if (client.termsAccepted !== true) {
    fail('Accept the Terms of use and read the Privacy notice before continuing.');
  }
  const existing = await browserSession(request, env);
  if (sessionStatus(existing) === 'approved') {
    const user = await loadApprovedProfile(env, existing);
    if (user) {
      return json({ status: 'approved', user });
    }
  }
  // Reuse an unclaimed pending browser request without rotating the browser cookie.
  if (existing && sessionStatus(existing) === 'pending' && !existing.telegram_user_id) {
    const challenge = (await hash(`login-request:${cookieValue(request)}`)).slice(0, 43);
    return json({
      status: 'pending',
      expiresAt: existing.pending_until * 1000,
      botUrl: telegramAuthUrl(env.TELEGRAM_BOT_USERNAME, challenge),
    });
  }
  const cookie = randomSecret();
  const challenge = (await hash(`login-request:${cookie}`)).slice(0, 43);
  const now = timestamp();
  const visit = await visitDigest(env, client.campaign);
  await createPendingLoginSession(
    env,
    {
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
      botUrl: telegramAuthUrl(env.TELEGRAM_BOT_USERNAME, challenge),
    },
    201,
    { 'Set-Cookie': sessionCookie(request, cookie, SESSION_SECONDS) },
  );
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

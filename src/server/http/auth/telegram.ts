import { messengerRequest } from './messenger-request.js';
import { finishTelegramLogin } from '../../use-cases/auth/telegram-approval.js';
import { visitDigest } from '../../models/campaign.js';
import {
  messengerUrl,
  whatsappConfig,
  discordConfig,
  type Messenger,
} from '../../core/messenger.js';
import { failCode, HttpError } from '../../../shared/errors.js';
import { sliceSafe } from '../../../shared/text.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { randomSecret } from '../../core/passwords.js';
import type { Env, Profile, BrowserState } from '../../core/types.js';
import { createPendingLoginSession, PENDING_MS } from '../../models/sessions.js';
import { cancelMessengerRegistration } from '../../models/auth-requests.js';
import { findUser, profileForUser } from '../../models/users.js';
import {
  browserSession,
  claimLogin,
  endBrowserSessions,
  sessionHeaders,
} from '../middlewares/session.js';
import { sessionStatus, sessionUserId } from '../../core/session.js';
import { json, readBody } from '../responses.js';

async function loadApprovedProfile(
  env: Env,
  session: BrowserState | null,
): Promise<Profile | null> {
  const userId = sessionUserId(session);
  const user = userId
    ? await findUser(
        env,
        userId,
        !session || 'status' in session || session.auth_method !== 'email',
      )
    : null;
  return user ? profileForUser(env, user) : null;
}

function trimText(value: unknown, limit = 250): string {
  return typeof value === 'string' ? sliceSafe(value, limit) : '';
}

// First match wins because several browser families also identify as Chrome or Safari.
const browsers: [RegExp, string][] = [
  [/Edg[A-Za-z]*\//, 'Edge'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/OPR\//, 'Opera'],
  [/Chrome|CriOS/, 'Chrome'],
  [/Safari/, 'Safari'],
];
const systems: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS/, 'macOS'],
  [/Linux/, 'Linux'],
];

function clientFamily(ua: string, families: [RegExp, string][]) {
  return families.find(([pattern]) => pattern.test(ua))?.[1] ?? '';
}

export function requestMetadata(request: Request, client: Record<string, unknown>) {
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf ?? {};
  const ua = trimText(request.headers.get('User-Agent'), 500);
  return {
    uiLanguage: trimText(client.language, 10),
    ip: trimText(request.headers.get('CF-Connecting-IP'), 100),
    country: trimText(cf.country),
    region: trimText(cf.region),
    city: trimText(cf.city),
    browser: clientFamily(ua, browsers),
    os: clientFamily(ua, systems),
  };
}

async function agreementId(session: BrowserState | null) {
  return session && 'status' in session && sessionStatus(session) === 'agreement'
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

function requireMessenger(env: Env, channel: Messenger) {
  if (channel === 'discord' && !discordConfig(env)) {
    failCode('DISCORD_UNAVAILABLE', 503);
  }
  if (channel === 'whatsapp' && !whatsappConfig(env)) {
    failCode('WHATSAPP_UNAVAILABLE', 503);
  }
  if (
    channel === 'telegram' &&
    (!env.TELEGRAM_BOT_USERNAME || (!env.dashboard && !env.TELEGRAM_BOT_TOKEN))
  ) {
    failCode('TELEGRAM_UNAVAILABLE', 503, undefined, 'Telegram sign-in is not configured.');
  }
}

export async function createLoginRequest(
  request: Request,
  env: Env,
  channel: Messenger = 'telegram',
): Promise<Response> {
  requireMessenger(env, channel);
  const client = await readBody(request);
  const existing = await browserSession(request, env);
  if (!env.dashboard && sessionStatus(existing) === 'approved') {
    const user = await loadApprovedProfile(env, existing);
    if (user) {
      return json({ status: 'approved', user });
    }
  }
  const cookie = `p.${randomSecret()}`;
  const discord =
    channel === 'discord'
      ? await messengerRequest(request, env, channel, client.language, cookie)
      : null;
  const challenge = discord?.challenge ?? (await hash(`login-request:${cookie}`)).slice(0, 43);
  const now = Date.now();
  const visit = env.dashboard ? null : await visitDigest(env, client.campaign);
  await createPendingLoginSession(
    env,
    {
      channel,
      cookieHash: `p.${await hash(cookie)}`,
      requestHash: await hash(challenge),
      now,
      visit,
      metadata: JSON.stringify({
        ...requestMetadata(request, client),
        ...(env.dashboard ? { dashboard: new URL(request.url).hostname } : {}),
      }),
    },
    { replaceCookieHash: existing?.cookie_hash },
  );
  return json(
    {
      status: 'pending',
      expiresAt: now + PENDING_MS,
      botUrl:
        channel === 'discord'
          ? discord?.botUrl
          : messengerUrl(env, channel, challenge, client.language),
    },
    201,
    sessionHeaders(request, env, cookie, PENDING_MS / 1000),
  );
}

export async function submitTelegramAgreement(request: Request, env: Env) {
  const input = await readBody(request);
  if (input.termsAccepted !== true && input.cancel !== true) {
    failCode('AGREEMENT_REQUIRED', 400);
  }
  const session = await browserSession(request, env);
  const expected = await agreementId(session);
  if (
    !session ||
    !('status' in session) ||
    !expected ||
    typeof input.agreementId !== 'string' ||
    !sameSecret(input.agreementId, expected)
  ) {
    failCode('SIGN_IN_EXPIRED', 409);
  }
  if (input.cancel === true) {
    await cancelMessengerRegistration(env, session);
    return json({ status: 'cancelled' });
  }
  try {
    await finishTelegramLogin(env, session);
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      await cancelMessengerRegistration(env, session);
    }
    throw error;
  }
  const claimed = await claimLogin(request, env);
  if (!claimed.session) {
    failCode('SIGN_IN_EXPIRED', 409);
  }
  return json({ status: 'approved' }, 200, claimed.headers);
}

export async function readAuthStatus(request: Request, env: Env): Promise<Response> {
  const { session, headers } = await claimLogin(request, env);
  const status = sessionStatus(session);
  if (status === 'approved') {
    const user = await loadApprovedProfile(env, session);
    if (!user) {
      return json({ status: 'expired', expiresAt: null, user: null });
    }
    return json(
      {
        status: 'approved',
        expiresAt: session
          ? 'status' in session
            ? session.pending_until
            : session.expires_at
          : null,
        user,
      },
      200,
      headers,
    );
  }
  return json({
    status,
    expiresAt: session ? ('status' in session ? session.pending_until : session.expires_at) : null,
    user: null,
  });
}

export async function logoutSession(request: Request, env: Env): Promise<Response> {
  await endBrowserSessions(request, env);
  return json({ ok: true }, 200, sessionHeaders(request, env, '', 0));
}

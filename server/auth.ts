import { approveTelegramLink, emailAuthRoute } from './email-auth.js';
import { fail } from './http.js';
import { rateLimit } from './rate-limit.js';
import type { Env, RouteContext, Session } from './types.js';
import { accountProfile, ensureUser, sessionAccount, telegramAccount } from './users.js';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const PENDING_SECONDS = 10 * 60;
export const hash = async (value: string) => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};
export function sameSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
const random = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
};
const now = () => Math.floor(Date.now() / 1000);
const trim = (value: unknown, limit = 250) =>
  typeof value === 'string' ? value.slice(0, limit) : '';
function cookieValue(request: Request) {
  return (
    (request.headers.get('Cookie') ?? '')
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('ritm_browser='))
      ?.slice(13) ?? ''
  );
}
export async function browserSession(request: Request, env: Env) {
  const cookie = cookieValue(request);
  if (!/^[\w-]{43}$/.test(cookie)) return null;
  return env.DB.prepare('SELECT * FROM browser_sessions WHERE cookie_hash=? AND expires_at>?')
    .bind(await hash(cookie), now())
    .first<Session>();
}
export const sessionUserId = sessionAccount;
export function sessionStatus(session: Session | null) {
  if (!session) return 'expired';
  if (session.status === 'pending' && session.pending_until <= now()) return 'expired';
  return session.status;
}

function metadata(request: Request, client: Record<string, unknown>) {
  const cf = (request as Request & { cf?: Record<string, unknown> }).cf ?? {};
  return {
    uiLanguage: trim(client.language, 10),
    userAgent: trim(request.headers.get('User-Agent'), 500),
    language: trim(request.headers.get('Accept-Language'), 150),
    ip: trim(request.headers.get('CF-Connecting-IP'), 100),
    country: trim(cf.country),
    region: trim(cf.region),
    city: trim(cf.city),
    timezone: trim(cf.timezone),
    network: trim(cf.asOrganization),
    browserTimezone: trim(client.timezone, 100),
    screen: trim(client.screen, 50),
    platform: trim(client.platform, 150),
    host: new URL(request.url).host,
  };
}

export async function authRoute(
  request: Request,
  env: Env,
  { url, tokenAccess, json, body }: RouteContext,
) {
  const path = url.pathname;
  if (path === '/api/auth/options' && request.method === 'GET')
    return json({ email: true, telegram: !!env.TELEGRAM_BOT_USERNAME, whatsapp: false });
  if (
    [
      '/api/auth/register',
      '/api/auth/login',
      '/api/auth/password-init',
      '/api/auth/resend',
      '/api/auth/forgot-password',
      '/api/auth/email/inspect',
      '/api/auth/email/complete',
      '/api/auth/email-preview',
    ].includes(path)
  )
    return emailAuthRoute(request, env, { url, json, body, fail });
  if (path === '/api/auth/request' && request.method === 'POST') {
    if (!env.TELEGRAM_BOT_USERNAME) fail('Telegram sign-in is not configured.', 503);
    await rateLimit(
      env,
      'telegram-login:' + (request.headers.get('CF-Connecting-IP') || 'local'),
      20,
      900,
    );
    const client = await body(request);
    const existing = await browserSession(request, env);
    if (sessionStatus(existing) === 'approved')
      return json({
        status: 'approved',
        user: await accountProfile(env, sessionUserId(existing) || ''),
      });
    // Reuse a still-pending browser request without rotating the browser cookie.
    if (existing && sessionStatus(existing) === 'pending') {
      const challenge = (await hash('login-request:' + cookieValue(request))).slice(0, 43);
      return json({
        status: 'pending',
        expiresAt: existing.pending_until * 1000,
        botUrl:
          'https://t.me/' +
          env.TELEGRAM_BOT_USERNAME.replace(/^@/, '') +
          '?start=auth_' +
          challenge,
      });
    }
    const cookie = random();
    const challenge = (await hash('login-request:' + cookie)).slice(0, 43);
    const timestamp = now();
    await env.DB.prepare(
      'DELETE FROM browser_sessions WHERE cookie_hash IN (SELECT cookie_hash FROM browser_sessions WHERE expires_at<=? LIMIT 100)',
    )
      .bind(timestamp)
      .run();
    await env.DB.prepare(
      "DELETE FROM browser_sessions WHERE cookie_hash IN (SELECT cookie_hash FROM browser_sessions WHERE status='pending' AND pending_until<=? LIMIT 100)",
    )
      .bind(timestamp)
      .run();
    await env.DB.prepare(
      'INSERT INTO browser_sessions(cookie_hash,request_hash,pending_until,expires_at,created_at,metadata) VALUES(?,?,?,?,?,?)',
    )
      .bind(
        await hash(cookie),
        await hash(challenge),
        timestamp + PENDING_SECONDS,
        timestamp + SESSION_SECONDS,
        timestamp,
        JSON.stringify(metadata(request, client)),
      )
      .run();
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    return json(
      {
        status: 'pending',
        expiresAt: (timestamp + PENDING_SECONDS) * 1000,
        botUrl:
          'https://t.me/' +
          env.TELEGRAM_BOT_USERNAME.replace(/^@/, '') +
          '?start=auth_' +
          challenge,
      },
      201,
      {
        'Set-Cookie':
          'ritm_browser=' +
          cookie +
          '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=' +
          SESSION_SECONDS +
          secure,
      },
    );
  }
  if (path === '/api/auth/status' && request.method === 'GET') {
    const session = await browserSession(request, env);
    return json({
      status: sessionStatus(session),
      expiresAt: session ? session.pending_until * 1000 : null,
      user:
        sessionStatus(session) === 'approved'
          ? await accountProfile(env, sessionUserId(session) || '')
          : null,
    });
  }
  if (path === '/api/auth/logout' && request.method === 'POST') {
    const session = await browserSession(request, env);
    if (session)
      await env.DB.prepare('DELETE FROM browser_sessions WHERE cookie_hash=?')
        .bind(session.cookie_hash)
        .run();
    return json({ ok: true }, 200, {
      'Set-Cookie':
        'ritm_browser=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0' +
        (url.protocol === 'https:' ? '; Secure' : ''),
    });
  }
  const match = path.match(/^\/api\/auth\/bot\/([\w-]{43})\/(inspect|decide)$/);
  if (match && request.method === 'POST') {
    if (!tokenAccess) fail('Not authorized.', 403);
    const input = await body(request);
    const userId = typeof input.userId === 'string' ? input.userId : '';
    if (!/^[1-9]\d{0,19}$/.test(userId)) fail('Invalid Telegram identity.', 403);
    const requestHash = await hash(match[1] || '');
    let session = await env.DB.prepare('SELECT * FROM browser_sessions WHERE request_hash=?')
      .bind(requestHash)
      .first<Session>();
    if (!session || session.expires_at <= now() || session.pending_until <= now())
      fail('This sign-in request has expired. Create a new request on the website.', 410);
    if (match[2] === 'inspect') {
      await env.DB.prepare(
        "UPDATE browser_sessions SET telegram_user_id=? WHERE request_hash=? AND status='pending' AND (telegram_user_id IS NULL OR telegram_user_id=?)",
      )
        .bind(userId, requestHash, userId)
        .run();
      session = await env.DB.prepare('SELECT * FROM browser_sessions WHERE request_hash=?')
        .bind(requestHash)
        .first<Session>();
      if (!session || session.telegram_user_id !== userId)
        fail('This request belongs to a different Telegram account.', 409);
      return json({
        purpose: session.purpose,
        status: sessionStatus(session),
        createdAt: session.created_at * 1000,
        metadata: JSON.parse(session.metadata) as Record<string, string>,
      });
    }
    if (session.telegram_user_id !== userId)
      fail('This request belongs to a different Telegram account.', 409);
    if (!['approve', 'deny'].includes(String(input.decision))) fail('Invalid decision.');
    const status = input.decision === 'approve' ? 'approved' : 'denied';
    const user = await telegramAccount(
      env,
      userId,
      (JSON.parse(session.metadata) as { uiLanguage?: string }).uiLanguage,
    );
    if (session.purpose === 'link' && status === 'approved') {
      await approveTelegramLink(env, session, userId, fail);
      const linked = await env.DB.prepare(
        'SELECT status FROM browser_sessions WHERE request_hash=?',
      )
        .bind(requestHash)
        .first<Session>();
      if (!linked || linked.status !== 'approved')
        fail('The account changed. Start linking again.', 409);
      return json({ status: 'approved', purpose: 'link' });
    }
    await env.DB.prepare(
      "UPDATE browser_sessions SET status=?,approved_at=?,expires_at=?,user_id=? WHERE request_hash=? AND telegram_user_id=? AND status='pending' AND pending_until>?",
    )
      .bind(status, now(), now() + SESSION_SECONDS, user.id, requestHash, userId, now())
      .run();
    session = await env.DB.prepare('SELECT * FROM browser_sessions WHERE request_hash=?')
      .bind(requestHash)
      .first<Session>();
    if (!session || session.telegram_user_id !== userId || session.status !== status)
      fail('The decision is already final or this request is unavailable.', 409);
    if (status === 'approved')
      await ensureUser(
        env,
        userId,
        (JSON.parse(session.metadata) as { uiLanguage?: string }).uiLanguage ||
          (JSON.parse(session.metadata) as { language?: string }).language,
      );
    return json({ status });
  }
  fail('Route not found.', 404);
}

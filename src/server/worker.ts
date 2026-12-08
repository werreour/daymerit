import { calendarRoute, fields, validate } from './calendar/routes.js';
import { eq } from 'drizzle-orm';
import { database } from './db/client.js';
import { users } from './db/schema.js';
import { publicOrigin } from '../shared/config.js';
import { authRoute } from './auth/auth.js';
import { browserSession, hash, sameSecret, sessionStatus, sessionUserId } from './auth/session.js';
import { botRoute } from './bot/store.js';
import { accountRoute } from './auth/linking.js';
import { readBody as body, fail, HttpError, json } from './http.js';
import { mcpRoute, tokenRoute } from './mcp/mcp.js';
import { oauthAccount, oauthPublic } from './mcp/oauth.js';
import type { Dispatch, Env } from './types.js';
import {
  accountExists,
  accountProfile,
  allowedUsers,
  ensureUser,
  languages,
} from './auth/users.js';
import { telegramWebhook } from './bot/webhook.js';

const handle: Dispatch = async function (request, env, principal) {
  const url = new URL(request.url);
  // Preserve old activity/guide links without forwarding credentials or breaking
  // authorization requests for existing integrations on the legacy origin.
  if (
    url.hostname === 'ritm.werreour.io' &&
    ['GET', 'HEAD'].includes(request.method) &&
    ['/', '/index.html', '/connect', '/connect.html'].includes(url.pathname) &&
    !url.searchParams.has('oauth')
  ) {
    const origin = publicOrigin(env.PUBLIC_URL);
    if (origin !== url.origin)
      return new Response(null, {
        status: 308,
        headers: { Location: origin + url.pathname + url.search, 'Cache-Control': 'no-store' },
      });
  }
  if (url.pathname.startsWith('/oauth/') || url.pathname.startsWith('/.well-known/'))
    return oauthPublic(request, env, { json, body });
  if (url.pathname === '/mcp') return mcpRoute(request, env, handle, { json, body, fail });
  if (url.pathname === '/webhook') return telegramWebhook(request, env, handle);
  if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) fail('Invalid request origin.', 403);
  const bearer = request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  const tokenAccess =
    !!env.APP_TOKEN &&
    env.APP_TOKEN.length >= 32 &&
    sameSecret(await hash(bearer), await hash(env.APP_TOKEN));
  if (
    !['GET', 'HEAD'].includes(request.method) &&
    !tokenAccess &&
    !principal &&
    origin !== url.origin
  ) {
    fail('Invalid request origin.', 403);
  }
  if (url.pathname.startsWith('/api/auth/')) {
    return authRoute(request, env, { url, tokenAccess, json, body, fail });
  }
  if (url.pathname.startsWith('/api/bot/')) {
    return botRoute(request, env, { url, tokenAccess, json, body, fail, validate, fields });
  }
  const session = tokenAccess ? null : await browserSession(request, env);
  if (!tokenAccess && !principal && sessionStatus(session) !== 'approved')
    fail('Sign in to your account.', 401);
  const userId =
    principal?.userId ||
    (tokenAccess
      ? request.headers.get('X-Ritm-User-Id') || allowedUsers(env)[0]
      : sessionUserId(session));
  if (!userId) fail('Sign in to your account.', 401);
  if (!tokenAccess && !(await accountExists(env, userId))) fail('Account is not available.', 403);
  const user = await ensureUser(env, userId);
  if (url.pathname === '/api/profile') {
    if (request.method === 'GET') return json(await accountProfile(env, userId));
    if (request.method === 'PATCH') {
      const input = await body(request);
      if (
        typeof input.language !== 'string' ||
        !languages.includes(input.language) ||
        Object.keys(input).some((k) => k !== 'language')
      )
        fail('Invalid language.');
      await database(env)
        .update(users)
        .set({ language: input.language })
        .where(eq(users.id, userId))
        .run();
      return json({ ...user, language: input.language });
    }
  }
  if (session?.auth_method === 'email' && !(await accountProfile(env, userId)).emailVerified)
    fail('Verify your email before continuing.', 403);
  if (url.pathname.startsWith('/api/oauth/'))
    return oauthAccount(request, env, userId, { url, json, body, fail });
  if (url.pathname.startsWith('/api/account/'))
    return accountRoute(request, env, userId, { url, json, body, fail });
  if (url.pathname.startsWith('/api/mcp/tokens'))
    return tokenRoute(request, env, userId, { url, json, body, fail });

  return calendarRoute(request, env, userId);
};

export default {
  async fetch(request: Request, env: Env) {
    try {
      return await handle(request, env);
    } catch (error) {
      if (!(error instanceof HttpError))
        console.error('Request failed', { kind: error instanceof Error ? error.name : 'Unknown' });
      return json(
        { error: error instanceof HttpError ? error.message : 'Could not process the request.' },
        error instanceof HttpError ? error.status : 500,
      );
    }
  },
};

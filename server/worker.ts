import { publicOrigin } from './config.js';
import {
  authRoute,
  browserSession,
  hash,
  sameSecret,
  sessionStatus,
  sessionUserId,
} from './auth.js';
import { botRoute } from './bot-store.js';
import { accountRoute } from './email-auth.js';
import { readBody as body, fail, HttpError, json } from './http.js';
import { mcpRoute, tokenRoute } from './mcp.js';
import { oauthAccount, oauthPublic } from './oauth.js';
import { validateDocument } from './rubric.js';
import { eventInput, guide, integer, parse, type EventInput } from './schemas.js';
import type { Activity, Dispatch, Env, GuideRow } from './types.js';
import { accountExists, accountProfile, allowedUsers, ensureUser, languages } from './users.js';
import { telegramWebhook } from './webhook.js';

const fields = ['date', 'time', 'title', 'points', 'context', 'description'] as const;
function validate(value: unknown): EventInput {
  const data = parse(eventInput, value);
  if (
    /[\p{Script=Cyrillic}\p{Script=Han}\p{Script=Arabic}]/u.test(
      [data.title, data.context, data.description].join(' '),
    )
  )
    fail('Translate the title, context and description into English before saving.');
  return data;
}

function validId(id: unknown) {
  return typeof id === 'string' && /^[a-zA-Z0-9:_-]{1,100}$/.test(id);
}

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
      await env.DB.prepare('UPDATE users SET language=? WHERE id=?')
        .bind(input.language, userId)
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

  if (url.pathname === '/api/rubric' && request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT document,version,updated_at FROM user_rubrics WHERE user_id=?',
    )
      .bind(userId)
      .first<GuideRow>();
    const etag = '"rubric-' + userId + '-' + row!.version + '"';
    if (request.headers.get('If-None-Match') === etag)
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, 'Cache-Control': 'no-store' },
      });
    return json(
      {
        ...parse(guide, JSON.parse(row!.document)),
        version: row!.version,
        updatedAt: row!.updated_at,
      },
      200,
      { ETag: etag },
    );
  }
  if (url.pathname === '/api/rubric' && request.method === 'PUT') {
    const input = await body(request);
    validateDocument(input.document, fail);
    if (!Number.isInteger(input.version)) fail('Current guide version required.');
    const result = await env.DB.prepare(
      'UPDATE user_rubrics SET document=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND version=?',
    )
      .bind(JSON.stringify(input.document), userId, input.version)
      .run();
    if (!result.meta.changes) fail('Guide has changed. Read it again.', 409);
    return json({ ...input.document, version: integer(input.version) + 1 });
  }
  if (url.pathname === '/api/events' && request.method === 'GET') {
    const offset = Number(url.searchParams.get('cursor') || '0');
    const expected = url.searchParams.get('snapshot');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) fail('Invalid cursor.');
    const revision = await env.DB.prepare('SELECT version FROM user_revisions WHERE user_id=?')
      .bind(userId)
      .first<{ version: number }>();
    if (!revision) fail('Account is unavailable.', 404);
    const etag = '"events-' + userId + '-' + revision.version + '"';
    if (!offset && request.headers.get('If-None-Match') === etag)
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, 'Cache-Control': 'no-store' },
      });
    if (offset && expected !== String(revision.version))
      fail('Calendar changed. Refresh and try again.', 409);
    const snapshots = await env.DB.batch([
      env.DB.prepare('SELECT version FROM user_revisions WHERE user_id=?').bind(userId),
      env.DB.prepare(
        'SELECT * FROM events WHERE user_id=? ORDER BY date DESC,time DESC,created_at DESC,id DESC LIMIT 51 OFFSET ?',
      ).bind(userId, offset),
    ]);
    const version = (snapshots[0]!.results[0] as { version: number }).version;
    if (offset && expected !== String(version))
      fail('Calendar changed. Refresh and try again.', 409);
    const rows = snapshots[1]!.results;
    return json(
      {
        events: rows.slice(0, 50),
        nextCursor: rows.length > 50 ? offset + 50 : null,
        snapshot: version,
      },
      200,
      { ETag: '"events-' + userId + '-' + version + '"' },
    );
  }
  if (url.pathname === '/api/events' && request.method === 'POST') {
    const input = await body(request);
    if (Object.keys(input).some((key) => ![...fields, 'id'].includes(key))) fail('Unknown field.');
    const data = validate({ context: '', description: '', ...input });
    const id = input.id ?? crypto.randomUUID();
    if (!validId(id)) fail('Invalid ID.');
    await env.DB.prepare(
      'INSERT INTO events (id, date, time, title, points, context, description,user_id) VALUES (?, ?, ?, ?, ?, ?, ?,?) ON CONFLICT(id) DO NOTHING',
    )
      .bind(id, ...fields.map((field) => data[field]), userId)
      .run();
    const event = await env.DB.prepare('SELECT * FROM events WHERE id = ? AND user_id=?')
      .bind(id, userId)
      .first<Activity>();
    if (!event || fields.some((field) => event[field] !== data[field]))
      fail('ID already belongs to a different activity.', 409);
    return json({ event }, 201);
  }
  const match = url.pathname.match(/^\/api\/events\/([^/]+)$/);
  if (match) {
    const id = decodeURIComponent(match[1] || '');
    if (!validId(id)) fail('Invalid ID.');
    const existing = await env.DB.prepare('SELECT * FROM events WHERE id = ? AND user_id=?')
      .bind(id, userId)
      .first<Activity>();
    if (!existing) fail('Activity not found.', 404);
    if (request.method === 'GET') return json({ event: existing });
    if (request.method === 'PATCH') {
      const input = await body(request);
      if (Object.keys(input).some((key) => ![...fields, 'version'].includes(key)))
        fail('Unknown field.');
      if (!Number.isInteger(input.version)) fail('Current activity version required.');
      const data = validate({ ...existing, ...input });
      const result = await env.DB.prepare(
        'UPDATE events SET date=?, time=?, title=?, points=?, context=?, description=?, version=version+1, updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? AND user_id=?',
      )
        .bind(...fields.map((field) => data[field]), id, input.version, userId)
        .run();
      if (!result.meta.changes) fail('Activity has changed. Read it again.', 409);
      return json({
        event: await env.DB.prepare('SELECT * FROM events WHERE id=? AND user_id=?')
          .bind(id, userId)
          .first(),
      });
    }
    if (request.method === 'DELETE') {
      const version = Number(url.searchParams.get('version'));
      if (!Number.isInteger(version) || version < 1) fail('Current activity version required.');
      const result = await env.DB.prepare(
        'DELETE FROM events WHERE id=? AND version=? AND user_id=?',
      )
        .bind(id, version, userId)
        .run();
      if (!result.meta.changes) fail('Activity has changed. Read it again.', 409);
      return json({ ok: true });
    }
  }
  fail('Route not found.', 404);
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

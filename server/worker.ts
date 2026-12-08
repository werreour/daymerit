import { and, desc, eq, sql } from 'drizzle-orm';
import { database } from './database.js';
import { events, userRubrics, userRevisions, users } from './database-schema.js';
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
import type { Dispatch, Env } from './types.js';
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

function validId(id: unknown): id is string {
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

  if (url.pathname === '/api/rubric' && request.method === 'GET') {
    const row = await database(env)
      .select()
      .from(userRubrics)
      .where(eq(userRubrics.user_id, userId))
      .get();
    if (!row) fail('Guide not found.', 404);
    const etag = '"rubric-' + userId + '-' + row.version + '"';
    if (request.headers.get('If-None-Match') === etag)
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, 'Cache-Control': 'no-store' },
      });
    return json(
      {
        ...parse(guide, JSON.parse(row.document)),
        version: row.version,
        updatedAt: row.updated_at,
      },
      200,
      { ETag: etag },
    );
  }
  if (url.pathname === '/api/rubric' && request.method === 'PUT') {
    const input = await body(request);
    validateDocument(input.document, fail);
    if (!Number.isInteger(input.version)) fail('Current guide version required.');
    const result = await database(env)
      .update(userRubrics)
      .set({
        document: JSON.stringify(input.document),
        version: sql`${userRubrics.version} + 1`,
        updated_at: sql`CURRENT_TIMESTAMP`,
      })
      .where(and(eq(userRubrics.user_id, userId), eq(userRubrics.version, integer(input.version))))
      .run();
    if (!result.meta.changes) fail('Guide has changed. Read it again.', 409);
    return json({ ...input.document, version: integer(input.version) + 1 });
  }
  if (url.pathname === '/api/events' && request.method === 'GET') {
    const offset = Number(url.searchParams.get('cursor') || '0');
    const expected = url.searchParams.get('snapshot');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) fail('Invalid cursor.');
    if (!offset && request.headers.has('If-None-Match')) {
      const revision = await database(env)
        .select({ version: userRevisions.version })
        .from(userRevisions)
        .where(eq(userRevisions.user_id, userId))
        .get();
      if (!revision) fail('Account is unavailable.', 404);
      const etag = '"events-' + userId + '-' + revision.version + '"';
      if (!offset && request.headers.get('If-None-Match') === etag)
        return new Response(null, {
          status: 304,
          headers: { ETag: etag, 'Cache-Control': 'no-store' },
        });
    }
    const db = database(env);
    const [revisions, rows] = await db.batch([
      db
        .select({ version: userRevisions.version })
        .from(userRevisions)
        .where(eq(userRevisions.user_id, userId)),
      db
        .select()
        .from(events)
        .where(eq(events.user_id, userId))
        .orderBy(desc(events.date), desc(events.time), desc(events.created_at), desc(events.id))
        .limit(51)
        .offset(offset),
    ]);
    const version = revisions[0]?.version;
    if (version === undefined) fail('Account is unavailable.', 404);
    if (offset && expected !== String(version))
      fail('Calendar changed. Refresh and try again.', 409);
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
    await database(env)
      .insert(events)
      .values({ id, ...data, user_id: userId })
      .onConflictDoNothing({ target: events.id })
      .run();
    const event = await database(env)
      .select()
      .from(events)
      .where(and(eq(events.id, id), eq(events.user_id, userId)))
      .get();
    if (!event || fields.some((field) => event[field] !== data[field]))
      fail('ID already belongs to a different activity.', 409);
    return json({ event }, 201);
  }
  const match = url.pathname.match(/^\/api\/events\/([^/]+)$/);
  if (match) {
    let id: string;
    try {
      id = decodeURIComponent(match[1] || '');
    } catch {
      fail('Invalid ID.');
    }
    if (!validId(id)) fail('Invalid ID.');
    const existing = await database(env)
      .select()
      .from(events)
      .where(and(eq(events.id, id), eq(events.user_id, userId)))
      .get();
    if (!existing) fail('Activity not found.', 404);
    if (request.method === 'GET') return json({ event: existing });
    if (request.method === 'PATCH') {
      const input = await body(request);
      if (Object.keys(input).some((key) => ![...fields, 'version'].includes(key)))
        fail('Unknown field.');
      if (!Number.isInteger(input.version)) fail('Current activity version required.');
      const data = validate({ ...existing, ...input });
      const event = await database(env)
        .update(events)
        .set({ ...data, version: sql`${events.version} + 1`, updated_at: sql`CURRENT_TIMESTAMP` })
        .where(
          and(
            eq(events.id, id),
            eq(events.version, integer(input.version)),
            eq(events.user_id, userId),
          ),
        )
        .returning()
        .get();
      if (!event) fail('Activity has changed. Read it again.', 409);
      return json({ event });
    }
    if (request.method === 'DELETE') {
      const version = Number(url.searchParams.get('version'));
      if (!Number.isInteger(version) || version < 1) fail('Current activity version required.');
      const result = await database(env)
        .delete(events)
        .where(and(eq(events.id, id), eq(events.version, version), eq(events.user_id, userId)))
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

import { and, desc, eq, sql } from 'drizzle-orm';
import { database } from '../db/client.js';
import { events, userRubrics, userRevisions } from '../db/schema.js';
import { readBody as body, fail, json } from '../http.js';
import { validateDocument } from '../../shared/rubric.js';
import { eventInput, guide, integer, parse, type EventInput } from '../../shared/schemas.js';
import type { Env } from '../types.js';
export const fields = ['date', 'time', 'title', 'points', 'context', 'description'] as const;
export function validate(value: unknown): EventInput {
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

export async function calendarRoute(request: Request, env: Env, userId: string): Promise<Response> {
  const url = new URL(request.url);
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
}

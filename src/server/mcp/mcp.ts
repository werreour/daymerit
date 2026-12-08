import { rateLimit } from '../rate-limit.js';
import { z } from 'zod';
import { hash } from '../auth/session.js';
import { errorMessage, fail, object, text } from '../http.js';
import { oauthAccess } from './oauth.js';
import { documentSchema, rubricMarkdown } from '../../shared/rubric.js';
import { eventFields, guide, parse } from '../../shared/schemas.js';
import type { Dispatch, Env, RouteContext } from '../types.js';
import { accountExists, ensureUser, accountVerifiedForConnections } from '../auth/users.js';
const string = { type: 'string' };
const integer = { type: 'integer' };
const properties = {
  date: string,
  time: string,
  title: string,
  points: integer,
  context: string,
  description: string,
};
const schema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
export const mcpTools = [
  {
    name: 'list_events',
    description:
      'Read your events, optionally filtered by inclusive dates. Returns up to 100 events with pagination.',
    inputSchema: schema({
      from: string,
      to: string,
      offset: { type: 'integer', minimum: 0, maximum: 1000000 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    }),
  },
  {
    name: 'get_event',
    description: 'Read one of your events and its current version.',
    inputSchema: schema({ id: string }, ['id']),
  },
  {
    name: 'create_event',
    description:
      'Directly save an English event with explicit signed points. No AI is called. Supply a stable unique id for idempotent retries.',
    inputSchema: schema({ id: string, ...properties }, ['id', 'date', 'time', 'title', 'points']),
  },
  {
    name: 'update_event',
    description:
      'Directly edit your event. Read it first, pass its current version, and change only requested fields.',
    inputSchema: schema({ id: string, version: integer, changes: schema(properties) }, [
      'id',
      'version',
      'changes',
    ]),
  },
  {
    name: 'delete_event',
    description: 'Delete your event only when requested. Requires its current version.',
    inputSchema: schema({ id: string, version: integer }, ['id', 'version']),
  },
  {
    name: 'get_scoring_guide',
    description:
      'Read your canonical English scoring guide, general instructions and version. Includes Markdown for models; notes and rule criteria support Markdown. Follow the general instructions for scoring.',
    inputSchema: schema({}),
  },
  {
    name: 'update_scoring_guide',
    description:
      'Replace your English guide, preserving unrelated rules. Points may be a fixed integer or {min,max}. Requires the current version. Does not rescore old events.',
    inputSchema: schema({ version: integer, document: documentSchema }, ['version', 'document']),
  },
].map((tool) => ({
  ...tool,
  annotations: {
    readOnlyHint: ['list_events', 'get_event', 'get_scoring_guide'].includes(tool.name),
    destructiveHint: ['update_event', 'delete_event', 'update_scoring_guide'].includes(tool.name),
    idempotentHint: true,
    openWorldHint: false,
  },
}));
export async function tokenRoute(
  request: Request,
  env: Env,
  userId: string,
  { url, json, body }: RouteContext,
) {
  if (!(await accountVerifiedForConnections(env, userId)))
    fail('Verify your email before connecting an assistant.', 403);
  if (url.pathname === '/api/mcp/tokens') {
    if (request.method === 'GET')
      return json({
        tokens: (
          await env.DB.prepare(
            'SELECT id,name,created_at FROM mcp_tokens WHERE user_id=? ORDER BY created_at DESC',
          )
            .bind(userId)
            .all()
        ).results,
      });
    if (request.method === 'POST') {
      const input = await body(request);
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80)
        fail('Name must contain 1–80 characters.');
      const token =
        'ritm_' + crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
      const id = crypto.randomUUID();
      await env.DB.prepare('INSERT INTO mcp_tokens(id,user_id,token_hash,name) VALUES(?,?,?,?)')
        .bind(id, userId, await hash(token), input.name.trim())
        .run();
      return json(
        { id, name: input.name.trim(), token, url: new URL('/mcp', request.url).href },
        201,
      );
    }
  }
  const match = url.pathname.match(/^\/api\/mcp\/tokens\/([\w-]+)$/);
  if (match && request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM mcp_tokens WHERE id=? AND user_id=?')
      .bind(match[1], userId)
      .run();
    return json({ ok: true });
  }
  fail('Route not found.', 404);
}
export async function mcpRoute(
  request: Request,
  env: Env,
  dispatch: Dispatch,
  { json, body }: Pick<RouteContext, 'json' | 'body' | 'fail'>,
) {
  const url = new URL(request.url);
  if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin)
    return json({ error: 'Invalid origin.' }, 403);
  const bearer = request.headers.get('Authorization')?.match(/^Bearer (ritm_[a-f0-9]{64})$/)?.[1];
  const legacy = bearer
    ? await env.DB.prepare('SELECT user_id FROM mcp_tokens WHERE token_hash=?')
        .bind(await hash(bearer))
        .first<{ user_id: string }>()
    : null;
  const token =
    (await oauthAccess(request, env)) ||
    (legacy ? { ...legacy, scope: 'calendar:read calendar:write' } : null);
  if (
    !token ||
    !(await accountExists(env, token.user_id)) ||
    !(await accountVerifiedForConnections(env, token.user_id))
  )
    return json({ error: 'Sign in to Daymerit to connect this app.' }, 401, {
      'WWW-Authenticate':
        'Bearer resource_metadata="' + url.origin + '/.well-known/oauth-protected-resource"',
    });
  await rateLimit(env, 'mcp-user:' + token.user_id, 120, 60);
  if (request.method !== 'POST')
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  let rpc: Record<string, unknown>;
  try {
    rpc = await body(request);
  } catch (error) {
    return json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: errorMessage(error) } },
      400,
    );
  }
  const error = (code: number, message: string, status = 200) =>
    json({ jsonrpc: '2.0', id: rpc.id ?? null, error: { code, message } }, status);
  if (
    rpc.jsonrpc !== '2.0' ||
    typeof rpc.method !== 'string' ||
    (Object.hasOwn(rpc, 'id') && typeof rpc.id !== 'string' && !Number.isInteger(rpc.id))
  )
    return error(-32600, 'Invalid request.', 400);
  const params = rpc.params ? object(rpc.params) : {};
  const meta = params._meta ? object(params._meta) : {};
  const version =
    meta['io.modelcontextprotocol/protocolVersion'] || request.headers.get('MCP-Protocol-Version');
  if (
    version &&
    !['2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'].includes(
      typeof version === 'string' ? version : '',
    )
  )
    return error(-32600, 'Unsupported protocol version.', 400);
  if (
    version === '2026-07-28' &&
    (request.headers.get('Mcp-Method') !== rpc.method ||
      (rpc.method === 'tools/call' && request.headers.get('Mcp-Name') !== params.name) ||
      request.headers.get('MCP-Protocol-Version') !== version)
  )
    return error(-32600, 'MCP metadata headers do not match request.', 400);
  if (!Object.hasOwn(rpc, 'id'))
    return rpc.method.startsWith('notifications/')
      ? new Response(null, { status: 202 })
      : error(-32600, 'Request ID required.', 400);
  const ok = (result: unknown) => json({ jsonrpc: '2.0', id: rpc.id, result });
  if (rpc.method === 'initialize')
    return ok({
      protocolVersion: ['2025-03-26', '2025-06-18', '2025-11-25'].includes(
        String(params.protocolVersion),
      )
        ? params.protocolVersion
        : '2025-11-25',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'Daymerit', version: '2.0.0' },
      instructions:
        'Use these tools to edit the authenticated owner’s private calendar directly. All stored content is English. No AI is called by these tools.',
    });
  if (rpc.method === 'ping') return ok({});
  if (rpc.method === 'tools/list')
    return ok({
      tools: mcpTools.filter((tool) =>
        token.scope
          .split(' ')
          .includes(tool.annotations.readOnlyHint ? 'calendar:read' : 'calendar:write'),
      ),
    });
  if (rpc.method !== 'tools/call') return error(-32601, 'Method not found.');
  const tool = mcpTools.find((t) => t.name === params.name);
  if (!tool) return error(-32602, 'Unknown tool.');
  const needed = tool.annotations.readOnlyHint ? 'calendar:read' : 'calendar:write';
  if (!token.scope.split(' ').includes(needed))
    return json(
      {
        jsonrpc: '2.0',
        id: rpc.id,
        error: { code: -32003, message: 'Additional permission is required.' },
      },
      403,
      {
        'WWW-Authenticate':
          'Bearer error="insufficient_scope", scope="' +
          needed +
          '", resource_metadata="' +
          url.origin +
          '/.well-known/oauth-protected-resource"',
      },
    );
  let args: Record<string, unknown>;
  try {
    args = parse(toolSchemas[tool.name] || z.never(), params.arguments || {});
  } catch {
    return error(-32602, 'Arguments do not match the tool schema.');
  }
  await ensureUser(env, token.user_id);
  const api = async (
    path: string,
    method = 'GET',
    data?: unknown,
  ): Promise<Record<string, unknown>> => {
    const response = await dispatch(
      new Request(url.origin + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(data ? { body: JSON.stringify(data) } : {}),
      }),
      env,
      { userId: token.user_id },
    );
    const result = object(await response.json());
    if (!response.ok)
      throw Object.assign(
        new Error(typeof result.error === 'string' ? result.error : 'Request failed.'),
        { status: response.status },
      );
    return result;
  };
  try {
    let result: Record<string, unknown> = {};
    if (tool.name === 'list_events') {
      const valid = (value: unknown) =>
        !value || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));
      if (!valid(args.from) || !valid(args.to)) throw new Error('Dates must use YYYY-MM-DD.');
      const limit = typeof args.limit === 'number' ? args.limit : 50,
        offset = typeof args.offset === 'number' ? args.offset : 0;
      const rows = await env.DB.prepare(
        'SELECT * FROM events WHERE user_id=? AND date>=? AND date<=? ORDER BY date DESC,time DESC,id DESC LIMIT ? OFFSET ?',
      )
        .bind(token.user_id, args.from || '0001-01-01', args.to || '9999-12-31', limit + 1, offset)
        .all();
      result = {
        events: rows.results.slice(0, limit),
        nextOffset: rows.results.length > limit ? offset + limit : null,
      };
    }
    if (tool.name === 'get_event')
      result = await api('/api/events/' + encodeURIComponent(text(args.id, 100, 'ID')));
    if (tool.name === 'create_event') result = await api('/api/events', 'POST', args);
    if (tool.name === 'update_event')
      result = await api('/api/events/' + encodeURIComponent(text(args.id, 100, 'ID')), 'PATCH', {
        ...object(args.changes),
        version: args.version,
      });
    if (tool.name === 'delete_event') {
      const before = await api('/api/events/' + encodeURIComponent(text(args.id, 100, 'ID')));
      result = {
        ...(await api(
          '/api/events/' +
            encodeURIComponent(text(args.id, 100, 'ID')) +
            '?version=' +
            String(typeof args.version === 'number' ? args.version : 0),
          'DELETE',
        )),
        date: object(before.event).date,
      };
    }
    if (tool.name === 'get_scoring_guide') {
      result = await api('/api/rubric');
      result.markdown = rubricMarkdown(parse(guide, { notes: result.notes, rules: result.rules }));
    }
    if (tool.name === 'update_scoring_guide') result = await api('/api/rubric', 'PUT', args);
    const date = result.event ? object(result.event).date : result.date;
    if (typeof date === 'string')
      result.url = new URL(
        '/?view=day&date=' + date + '&screen=period&month=' + date.slice(0, 7),
        url.origin,
      ).href;
    if (tool.name.includes('scoring_guide'))
      result.url = new URL('/?screen=rubric', url.origin).href;
    return ok({
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
    });
  } catch (failure) {
    return ok({
      isError: true,
      content: [
        {
          type: 'text',
          text:
            failure instanceof Error && 'status' in failure
              ? failure.message
              : 'Invalid tool request.',
        },
      ],
    });
  }
}

const id = z.string().regex(/^[a-zA-Z0-9:_-]{1,100}$/),
  version = z.int().positive();
const toolSchemas: Record<string, z.ZodType<Record<string, unknown>>> = {
  list_events: z.strictObject({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    offset: z.int().min(0).max(1000000).optional(),
    limit: z.int().min(1).max(100).optional(),
  }),
  get_event: z.strictObject({ id }),
  create_event: z.strictObject({
    id,
    ...eventFields,
    context: eventFields.context.default(''),
    description: eventFields.description.default(''),
  }),
  update_event: z.strictObject({ id, version, changes: z.object(eventFields).partial().strict() }),
  delete_event: z.strictObject({ id, version }),
  get_scoring_guide: z.strictObject({}),
  update_scoring_guide: z.strictObject({ version, document: guide }),
};

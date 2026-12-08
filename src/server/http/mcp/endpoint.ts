import { HttpError } from '../../../shared/errors.js';
import { json, readBody } from '../responses.js';
import type { Env } from '../../core/types.js';
import type { OAuthAccessRow } from '../../models/oauth.js';
import { requiredToolScope } from './tools.js';
import { serveMcp } from './server.js';

export async function mcpRoute(request: Request, env: Env, principal: OAuthAccessRow) {
  const origin = new URL(request.url).origin;
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }
  let body: Record<string, unknown>;
  try {
    body = await readBody(request);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof HttpError ? error.message : 'Could not parse request body.';
    const code = status === 400 ? -32700 : -32000;
    return json({ jsonrpc: '2.0', id: null, error: { code, message } }, status);
  }
  const challenge = missingScope(body, principal.scope, origin);
  if (challenge) {
    return challenge;
  }
  return serveMcp(request, body, env, principal);
}

function missingScope(body: Record<string, unknown>, scopes: string, origin: string) {
  if (body.method !== 'tools/call') {
    return null;
  }
  const params = body.params;
  if (!params || typeof params !== 'object' || Array.isArray(params) || !('name' in params)) {
    return null;
  }
  const scope = requiredToolScope(params.name);
  if (!scope || scopes.split(' ').includes(scope)) {
    return null;
  }
  return json(
    {
      jsonrpc: '2.0',
      id: typeof body.id === 'string' || typeof body.id === 'number' ? body.id : null,
      error: { code: -32003, message: 'Additional permission is required.' },
    },
    403,
    {
      'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${scope}", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    },
  );
}

import { requireRequestOrigin } from './same-origin.js';
import type { MiddlewareHandler } from 'hono';
import { timestamp } from '../../core/clock.js';
import type { AppContext } from '../../core/context.js';
import { hash } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { findAccessTokenGrant, type OAuthAccessRow } from '../../models/oauth.js';
import { json } from '../responses.js';

// MCP is backend-to-backend: only an OAuth access token can establish identity.
export const mcpOAuth: MiddlewareHandler<AppContext> = async (c, next) => {
  const origin = new URL(c.req.url).origin;
  requireRequestOrigin(c.req.raw, false);
  const principal = await oauthAccess(c.req.raw, c.env);
  if (!principal) {
    return json({ error: 'Sign in to Daymerit to connect this app.' }, 401, {
      'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    });
  }
  c.set('mcpPrincipal', principal);
  await next();
};

export async function oauthAccess(request: Request, env: Env): Promise<OAuthAccessRow | null> {
  const token = request.headers.get('Authorization')?.match(/^Bearer (rat_[\w-]{43})$/)?.[1];
  if (!token) {
    return null;
  }
  const tokenHash = await hash(token);
  const resource = new URL('/mcp', request.url).href;
  const grant = await findAccessTokenGrant(env, tokenHash, timestamp(), resource);
  if (!grant) {
    return null;
  }
  return grant;
}

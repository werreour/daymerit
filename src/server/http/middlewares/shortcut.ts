import type { MiddlewareHandler } from 'hono';
import type { AppContext } from '../../core/context.js';
import { hash } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { authenticateShortcutToken, type ShortcutPrincipal } from '../../models/shortcuts.js';
import { json } from '../responses.js';
import { requireRequestOrigin } from './same-origin.js';

const SHORTCUT_BEARER_HEADER = /^Bearer (dm_sc_[\w-]{43})$/;

async function shortcutAccess(request: Request, env: Env): Promise<ShortcutPrincipal | null> {
  const token = request.headers.get('Authorization')?.match(SHORTCUT_BEARER_HEADER)?.[1];
  if (!token) {
    return null;
  }
  const tokenHash = await hash(token);
  return authenticateShortcutToken(env, tokenHash);
}

// Shortcuts are external clients: only a personal shortcut bearer token can establish identity.
export const shortcutBearer: MiddlewareHandler<AppContext> = async (c, next) => {
  requireRequestOrigin(c.req.raw, false);
  const principal = await shortcutAccess(c.req.raw, c.env);
  if (!principal) {
    return json({ error: 'Invalid or revoked shortcut token.' }, 401, {
      'WWW-Authenticate': 'Bearer realm="daymerit-shortcuts"',
    });
  }
  c.set('shortcutPrincipal', principal);
  await next();
};

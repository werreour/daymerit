import { randomSecret } from '../../core/passwords.js';
import { parse, serialize } from 'hono/utils/cookie';
import { hash } from '../../core/crypto.js';
import {
  claimHandoff,
  deleteAllSessionsForUser,
  deleteSessionByCookieHash,
  isHandoff,
  sessionSeconds,
  findActiveSessionByCookieHash,
  findApprovedAccountSessionByCookieHash,
  type ApprovedAccountSession,
} from '../../models/sessions.js';
import type { Env, BrowserState } from '../../core/types.js';

const legacyName = 'ritm_browser';
function cookieName(request: Request, env?: Env) {
  if (env?.dashboard) {
    return '__Host-daymerit_stats';
  }
  return new URL(request.url).protocol === 'https:' ? '__Host-daymerit' : legacyName;
}

export function cookieValue(request: Request, env?: Env): string {
  const name = cookieName(request, env);
  const header = request.headers.get('Cookie') ?? '';
  const value = parse(header, name)[name];
  if (value !== undefined || name !== '__Host-daymerit') {
    return value ?? '';
  }
  // Existing HTTPS app sessions can complete their original lifetime.
  const legacy = parse(header, legacyName)[legacyName] ?? '';
  return /^[\w-]{43}$/.test(legacy) ? legacy : '';
}

async function sessionCookieHash(request: Request, env: Env, pending = false) {
  const cookie = cookieValue(request, env);
  if (pending && /^p\.[\w-]{43}$/.test(cookie)) {
    return `p.${await hash(cookie)}`;
  }
  return /^[\w-]{43}$/.test(cookie) ? hash(cookie) : null;
}

async function lookup(request: Request, env: Env) {
  const key = await sessionCookieHash(request, env, true);
  return key ? findActiveSessionByCookieHash(env, key, Date.now()) : null;
}

export async function browserSession(request: Request, env: Env): Promise<BrowserState | null> {
  const state = await lookup(request, env);
  return state && !('status' in state) && isHandoff(state.cookie_hash) ? null : state;
}

export async function claimLogin(request: Request, env: Env) {
  const state = await lookup(request, env);
  if (!state || 'status' in state || !isHandoff(state.cookie_hash)) {
    return { session: state, headers: {} };
  }
  const cookie = randomSecret();
  const session = await claimHandoff(env, state.cookie_hash, await hash(cookie), Date.now());
  return {
    session,
    headers: session ? sessionHeaders(request, env, cookie, sessionSeconds(env)) : {},
  };
}

export async function endBrowserSessions(request: Request, env: Env) {
  const state = await lookup(request, env);
  if (!state) {
    return;
  }
  // An unclaimed approval can cancel only its own handoff.
  if ('status' in state || isHandoff(state.cookie_hash)) {
    await deleteSessionByCookieHash(env, state.cookie_hash);
    return;
  }
  await deleteAllSessionsForUser(env, state.user_id, state.cookie_hash);
}

export async function approvedAccountSession(
  request: Request,
  env: Env,
): Promise<ApprovedAccountSession | null> {
  const cookieHash = await sessionCookieHash(request, env);
  if (!cookieHash) {
    return null;
  }
  return findApprovedAccountSessionByCookieHash(env, cookieHash, Date.now());
}

export function sessionHeaders(request: Request, env: Env, value: string, maxAge: number) {
  const name = cookieName(request, env);
  const headers = new Headers();
  const options = { httpOnly: true, sameSite: 'Strict', secure: name !== legacyName } as const;
  headers.append(
    'Set-Cookie',
    serialize(name, value, {
      ...options,
      path: name === legacyName ? '/api' : '/',
      maxAge,
    }),
  );
  if (
    name === '__Host-daymerit' &&
    parse(request.headers.get('Cookie') ?? '', legacyName)[legacyName]
  ) {
    headers.append(
      'Set-Cookie',
      serialize(legacyName, '', { ...options, path: '/api', maxAge: 0 }),
    );
  }
  return headers;
}

import { parse, serialize } from 'hono/utils/cookie';
import { timestamp } from '../../core/clock.js';
import { hash } from '../../core/crypto.js';
import {
  findActiveSessionByCookieHash,
  findApprovedAccountSessionByCookieHash,
  type ApprovedAccountSession,
} from '../../models/sessions.js';
import type { Env, Session } from '../../core/types.js';

export function cookieValue(request: Request): string {
  return parse(request.headers.get('Cookie') ?? '', 'ritm_browser').ritm_browser ?? '';
}

async function sessionCookieHash(request: Request): Promise<string | null> {
  const cookie = cookieValue(request);
  if (!/^[\w-]{43}$/.test(cookie)) {
    return null;
  }
  return hash(cookie);
}

export async function browserSession(request: Request, env: Env): Promise<Session | null> {
  const cookieHash = await sessionCookieHash(request);
  if (!cookieHash) {
    return null;
  }
  return findActiveSessionByCookieHash(env, cookieHash, timestamp());
}

export async function approvedAccountSession(
  request: Request,
  env: Env,
): Promise<ApprovedAccountSession | null> {
  const cookieHash = await sessionCookieHash(request);
  if (!cookieHash) {
    return null;
  }
  return findApprovedAccountSessionByCookieHash(env, cookieHash, timestamp());
}

export function sessionCookie(request: Request, value: string, maxAge: number): string {
  return serialize('ritm_browser', value, {
    httpOnly: true,
    sameSite: 'Strict',
    path: '/api',
    maxAge,
    secure: new URL(request.url).protocol === 'https:',
  });
}

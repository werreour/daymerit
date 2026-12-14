import { isStatsTelegramOwner, statsOwner } from '../../models/usage.js';
import type { MiddlewareHandler } from 'hono';
import { ACCOUNT_PRECONDITION_HEADER } from '../../../shared/config.js';
import { failCode, fail } from '../../../shared/errors.js';
import type { AppContext } from '../../core/context.js';
import { requireRecentAccountSession, sessionStatus, sessionUserId } from '../../core/session.js';
import { Calendar } from '../../use-cases/calendar.js';
import { approvedAccountSession } from './session.js';

export const accountSession: MiddlewareHandler<AppContext> = async (c, next) => {
  const resolved = await approvedAccountSession(c.req.raw, c.env);
  if (!resolved || sessionStatus(resolved.session) !== 'approved') {
    failCode('SIGN_IN_REQUIRED', 401);
  }
  if (!sessionUserId(resolved.session)) {
    failCode('SIGN_IN_REQUIRED', 401);
  }
  if (!resolved.user) {
    failCode('ACCOUNT_UNAVAILABLE', 403);
  }
  // A precondition prevents multi-request exports mixing sessions. It never selects identity.
  const expectedAccount = c.req.header(ACCOUNT_PRECONDITION_HEADER);
  if (expectedAccount !== undefined && expectedAccount !== resolved.user.id) {
    failCode('ACCOUNT_CHANGED', 409);
  }
  c.set('session', resolved.session);
  c.set('user', resolved.user);
  c.set('emailVerified', resolved.emailVerified);
  c.set('calendar', new Calendar(c.env, resolved.user.id));
  await next();
};

export const verifiedEmailSession: MiddlewareHandler<AppContext> = async (c, next) => {
  if (c.get('session').auth_method === 'email' && !c.get('emailVerified')) {
    failCode('EMAIL_UNVERIFIED', 403);
  }
  await next();
};

export function recentAccountSession(message?: string): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    requireRecentAccountSession(c.get('session'), c.get('user').id, message);
    await next();
  };
}

export const statsSession: MiddlewareHandler<AppContext> = async (c, next) => {
  const owner = statsOwner(c.env);
  const session = c.get('session');
  if (!owner || c.get('user').id !== owner || session.purpose !== 'login') {
    fail('Route not found.', 404);
  }
  if (session.auth_method === 'telegram') {
    const linked = await isStatsTelegramOwner(c.env, session.telegram_user_id);
    if (!linked) {
      fail('Route not found.', 404);
    }
  } else if (session.auth_method !== 'email' || !c.get('emailVerified')) {
    fail('Route not found.', 404);
  }
  await next();
};

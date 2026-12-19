import type { MiddlewareHandler } from 'hono';
import { ACCOUNT_PRECONDITION_HEADER } from '../../../shared/config.js';
import { failCode } from '../../../shared/errors.js';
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
  c.set('replayScope', resolved.replayScope);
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

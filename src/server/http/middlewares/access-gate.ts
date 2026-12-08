import type { MiddlewareHandler } from 'hono';
import { ACCOUNT_PRECONDITION_HEADER } from '../../../shared/config.js';
import { fail } from '../../../shared/errors.js';
import type { AppContext } from '../../core/context.js';
import { sessionStatus, sessionUserId } from '../../core/session.js';
import { Calendar } from '../../use-cases/calendar.js';
import { approvedAccountSession } from './session.js';

export const accountSession: MiddlewareHandler<AppContext> = async (c, next) => {
  const resolved = await approvedAccountSession(c.req.raw, c.env);
  if (!resolved || sessionStatus(resolved.session) !== 'approved') {
    fail('Sign in to your account.', 401);
  }
  if (!sessionUserId(resolved.session)) {
    fail('Sign in to your account.', 401);
  }
  if (!resolved.user) {
    fail('Account is not available.', 403);
  }
  // A precondition prevents multi-request exports mixing sessions. It never selects identity.
  const expectedAccount = c.req.header(ACCOUNT_PRECONDITION_HEADER);
  if (expectedAccount !== undefined && expectedAccount !== resolved.user.id) {
    fail('The signed-in account changed. Refresh and try again.', 409);
  }
  c.set('session', resolved.session);
  c.set('user', resolved.user);
  c.set('emailVerified', resolved.emailVerified);
  c.set('calendar', new Calendar(c.env, resolved.user.id));
  await next();
};

export const verifiedEmailSession: MiddlewareHandler<AppContext> = async (c, next) => {
  if (c.get('session').auth_method === 'email' && !c.get('emailVerified')) {
    fail('Verify your email before continuing.', 403);
  }
  await next();
};

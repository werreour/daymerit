import type { MiddlewareHandler } from 'hono';
import { fail } from '../../../shared/errors.js';
import type { AppContext } from '../../core/context.js';

export const apiOrigin: MiddlewareHandler<AppContext> = async (c, next) => {
  requireRequestOrigin(c.req.raw, !['GET', 'HEAD'].includes(c.req.method));
  await next();
};

export const optionalSameOrigin: MiddlewareHandler<AppContext> = async (c, next) => {
  requireRequestOrigin(c.req.raw, false);
  await next();
};

export function requireRequestOrigin(request: Request, required: boolean): void {
  const origin = new URL(request.url).origin;
  const supplied = request.headers.get('Origin');
  if (supplied !== null && supplied !== origin) {
    fail('Invalid request origin.', 403);
  }
  if (required && supplied !== origin) {
    fail('Invalid request origin.', 403);
  }
}

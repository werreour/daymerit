import type { ErrorHandler } from 'hono';
import type { AppContext } from '../core/context.js';
import { HttpError } from '../../shared/errors.js';
import { formatOAuthError } from './oauth-errors.js';
import { json } from './responses.js';
export const requestError: ErrorHandler<AppContext> = (error, c) => {
  if (c.req.path.startsWith('/oauth/') || c.req.path.startsWith('/.well-known/')) {
    return formatOAuthError(error);
  }
  if (!(error instanceof HttpError)) {
    console.error('Request failed', { kind: error.name });
  }
  return json(
    {
      error: error instanceof HttpError ? error.message : 'Could not process the request.',
      ...(c.req.path.startsWith('/api/')
        ? {
            code:
              error instanceof HttpError
                ? (error.applicationCode ?? 'REQUEST_FAILED')
                : 'REQUEST_FAILED',
          }
        : {}),
    },
    error instanceof HttpError ? error.status : 500,
    error instanceof HttpError ? error.headers : undefined,
  );
};

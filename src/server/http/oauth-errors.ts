import { HttpError } from '../../shared/errors.js';
import { OAuthError } from '../use-cases/oauth/validation.js';
import { json } from './responses.js';

export function formatOAuthError(failure: unknown): Response {
  if (failure instanceof OAuthError) {
    return json(
      { error: failure.code, error_description: failure.message },
      failure.status,
      failure.headers,
    );
  }
  if (failure instanceof HttpError) {
    return json(
      { error: 'invalid_request', error_description: failure.message },
      failure.status,
      failure.headers,
    );
  }
  console.error('OAuth request failed', {
    kind: failure instanceof Error ? failure.name : 'Unknown',
  });
  return json({ error: 'server_error', error_description: 'Authorization failed.' }, 500);
}

import { z } from 'zod';
import {
  connectionsPageSchema,
  type ConnectionItem,
  type ConnectionsPage,
} from '../../shared/connections-api.js';
import { requestJson } from './transport.js';

export { connectionsPageSchema };

export const oauthConsentInfoSchema = z.object({
  name: z.string(),
  returnHost: z.string(),
  scope: z.string(),
});

function isAllowedOAuthRedirect(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:') {
      return true;
    }
    if (url.protocol !== 'http:') {
      return false;
    }
    const host = url.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

export const oauthConsentDecisionSchema = z.object({
  redirect: z.string().refine(isAllowedOAuthRedirect, { message: 'Invalid redirect URL.' }),
});

export type Connection = ConnectionItem;
export type { ConnectionsPage };
export type OAuthConsentInfo = z.infer<typeof oauthConsentInfoSchema>;

export function connectionsPagePath(
  params: {
    cursor?: string | undefined;
    limit?: number | undefined;
  } = {},
): string {
  const query = new URLSearchParams();
  if (params.limit !== undefined) {
    query.set('limit', String(params.limit));
  }
  if (params.cursor !== undefined) {
    query.set('cursor', params.cursor);
  }
  const encoded = query.toString();
  return encoded ? `/api/oauth/connections?${encoded}` : '/api/oauth/connections';
}

export function listConnections(params: {
  expectedAccount: string;
  cursor?: string | undefined;
  limit?: number | undefined;
  signal?: AbortSignal | undefined;
}): Promise<ConnectionsPage> {
  return requestJson(connectionsPagePath({ cursor: params.cursor, limit: params.limit }), {
    schema: connectionsPageSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function deleteConnection(params: {
  id: string;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<unknown> {
  return requestJson(`/api/oauth/connections/${encodeURIComponent(params.id)}`, {
    method: 'DELETE',
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function getOAuthConsent(params: {
  query: Record<string, string>;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<OAuthConsentInfo> {
  const search = new URLSearchParams(params.query);
  return requestJson(`/api/oauth/consent?${search.toString()}`, {
    schema: oauthConsentInfoSchema,
    fallbackError: 'Could not process the request.',
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function submitOAuthConsent(params: {
  input: Record<string, string>;
  decision: 'approve' | 'deny';
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}) {
  return requestJson('/api/oauth/consent', {
    method: 'POST',
    data: { ...params.input, decision: params.decision },
    schema: oauthConsentDecisionSchema,
    fallbackError: 'Could not process the request.',
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

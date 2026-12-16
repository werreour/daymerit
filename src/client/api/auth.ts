import { appVisit } from '../campaign.js';
import { z } from 'zod';
import { emailInspectResponseSchema } from '../../shared/account-api.js';
import {
  ApiError,
  fetchRawJson,
  parseRetryAfterSeconds,
  requestJson,
  responseError,
} from './transport.js';

const campaign = appVisit();
export const AUTH_TIMEOUT_MS = 20_000;
const TELEGRAM_STATUS_TIMEOUT_MS = 10_000;
export const AUTH_ERROR = 'Could not connect to the server.';

export const emailInspectSchema = emailInspectResponseSchema;

export const passwordInitSchema = z.object({
  salt: z.string(),
});

export const authStatusSchema = z.object({
  status: z.string().optional(),
});

export const authOptionsSchema = z.object({
  telegram: z.boolean().optional(),
  discord: z.boolean().optional(),
  whatsapp: z.boolean().optional(),
  agreementId: z.string().optional(),
});

export const telegramAuthResponseSchema = z.object({
  status: z.string(),
  expiresAt: z.number().nullable().optional(),
  botUrl: z.string().optional(),
  error: z.string().optional(),
});

export type EmailAuthEndpoint = 'login' | 'register' | 'forgot-password' | 'email/complete';
export type EmailAuthOutcome = 'approved' | 'check_email' | 'verification_required';
export type TelegramAuthResponse = z.infer<typeof telegramAuthResponseSchema>;

export function getAuthOptions(options: { signal?: AbortSignal | undefined } = {}) {
  return requestJson('/api/auth/options', {
    schema: authOptionsSchema,
    fallbackError: AUTH_ERROR,
    signal: options.signal,
  });
}

let lastInspectedChallenge: { token: string; email: string } | null = null;

export function getInspectedChallengeEmail(token: string | null): string | null {
  if (!token || !lastInspectedChallenge || lastInspectedChallenge.token !== token) {
    return null;
  }
  return lastInspectedChallenge.email;
}

export function clearInspectedChallengeEmail(): void {
  lastInspectedChallenge = null;
}

export async function inspectEmailChallenge(params: {
  token: string;
  signal?: AbortSignal | undefined;
}) {
  const result = await requestJson('/api/auth/email/inspect', {
    method: 'POST',
    data: { token: params.token },
    schema: emailInspectSchema,
    timeoutMs: AUTH_TIMEOUT_MS,
    fallbackError: AUTH_ERROR,
    signal: params.signal,
  });
  lastInspectedChallenge = result.email ? { token: params.token, email: result.email } : null;
  return result;
}

export function initEmailPassword(params: { email: string; signal?: AbortSignal | undefined }) {
  return requestJson('/api/auth/password-init', {
    method: 'POST',
    data: { email: params.email },
    schema: passwordInitSchema,
    timeoutMs: AUTH_TIMEOUT_MS,
    fallbackError: AUTH_ERROR,
    signal: params.signal,
  });
}

export async function submitEmailFlow(params: {
  endpoint: EmailAuthEndpoint;
  termsAccepted?: boolean;
  email: string;
  clientHash?: string | undefined;
  language: string;
  token?: string | null | undefined;
  signal?: AbortSignal | undefined;
}): Promise<EmailAuthOutcome> {
  const { response, data } = await fetchRawJson(`/api/auth/${params.endpoint}`, {
    method: 'POST',
    data: {
      termsAccepted: params.termsAccepted || undefined,
      campaign: params.endpoint === 'register' ? campaign : undefined,
      email: params.email,
      clientHash: params.clientHash,
      language: params.language,
      token: params.token,
    },
    timeoutMs: AUTH_TIMEOUT_MS,
    signal: params.signal,
  });
  const parsed = authStatusSchema.safeParse(data);
  const status = parsed.success ? parsed.data.status : undefined;
  if (status === 'verification_required') {
    return 'verification_required';
  }
  if (!response.ok) {
    throw new ApiError(
      responseError(data, AUTH_ERROR),
      response.status,
      parseRetryAfterSeconds(response.headers.get('Retry-After')),
    );
  }
  return status === 'approved' ? 'approved' : 'check_email';
}

export function resendEmailAuth(params: {
  endpoint: 'resend' | 'forgot-password';
  email: string;
  language: string;
  signal?: AbortSignal | undefined;
}): Promise<unknown> {
  return requestJson(`/api/auth/${params.endpoint}`, {
    method: 'POST',
    data: {
      email: params.email,
      language: params.language,
      campaign: params.endpoint === 'resend' ? campaign : undefined,
    },
    timeoutMs: AUTH_TIMEOUT_MS,
    fallbackError: AUTH_ERROR,
    signal: params.signal,
  });
}

export function submitTelegramAgreement(agreementId: string, accept: boolean, signal: AbortSignal) {
  return requestJson('/api/auth/telegram/agreement', {
    signal,
    method: 'POST',
    data: accept ? { agreementId, termsAccepted: true } : { agreementId, cancel: true },
    schema: z.object({ status: z.enum(['approved', 'cancelled']) }),
    timeoutMs: AUTH_TIMEOUT_MS,
  });
}

export function requestTelegramAuth(params: {
  channel?: 'telegram' | 'whatsapp' | 'discord';
  payload: Record<string, unknown>;
  signal?: AbortSignal | undefined;
}): Promise<TelegramAuthResponse> {
  return requestJson(
    params.channel === 'discord'
      ? '/api/auth/discord/request'
      : params.channel === 'whatsapp'
        ? '/api/auth/whatsapp/request'
        : '/api/auth/request',
    {
      method: 'POST',
      data: { ...params.payload, campaign },
      schema: telegramAuthResponseSchema,
      signal: params.signal,
    },
  );
}

export function pollTelegramAuthStatus(
  options: { signal?: AbortSignal | undefined } = {},
): Promise<TelegramAuthResponse> {
  return requestJson('/api/auth/status', {
    schema: telegramAuthResponseSchema,
    timeoutMs: TELEGRAM_STATUS_TIMEOUT_MS,
    fallbackError: AUTH_ERROR,
    signal: options.signal,
  });
}

export function logoutSession(
  options: { signal?: AbortSignal | undefined } = {},
): Promise<unknown> {
  return requestJson('/api/auth/logout', {
    method: 'POST',
    data: {},
    signal: options.signal,
  });
}

import { promptForApproval, promptSchema } from './approval.js';
import { applicationErrors, isApplicationCode } from '../../shared/api-errors.js';
import { z } from 'zod';
import { ACCOUNT_PRECONDITION_HEADER } from '../../shared/config.js';

export const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RETRY_AFTER_SECONDS = 3600;
const SAVE_ERROR = 'Could not save your changes. Please try again.';
const REQUEST_ERROR = 'Could not process the request.';
const CONNECTION_REQUEST_INVALID = 'This connection request is invalid or has expired.';
const errorBodySchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  error_description: z.string().optional(),
});

// Map server-specific or protocol-level messages onto localized UI catalog keys without
// collapsing distinct user-facing warnings (such as non-merged Telegram calendars or security gates).
const API_ERROR_ALIASES: Readonly<Record<string, string>> = {
  'Invalid Telegram sign-in link': REQUEST_ERROR,
  'Password proof is invalid.': REQUEST_ERROR,
  'This link is invalid or has expired. Request a new link.':
    'This link is invalid or has expired.',
  'Email is invalid.': 'Enter a valid email address.',
  'Link is invalid.': 'This link is invalid or has expired.',
  'This email is already linked. Sign in instead.':
    'An account already uses this email. Sign in instead.',
  'Telegram sign-in is not configured.': 'Telegram is not configured.',
  'Account is unavailable.': 'Account is not available.',
  'A secure authorization code flow with PKCE S256 is required.': CONNECTION_REQUEST_INVALID,
  'Invalid resource.': CONNECTION_REQUEST_INVALID,
  'OAuth state is required.': CONNECTION_REQUEST_INVALID,
  'Invalid decision.': CONNECTION_REQUEST_INVALID,
  'Invalid linking request.': CONNECTION_REQUEST_INVALID,
  'Authorization failed.': REQUEST_ERROR,
  'Choose a language or time zone.': SAVE_ERROR,
  'Invalid request origin.': REQUEST_ERROR,
  'Object required.': REQUEST_ERROR,
  'Request body required.': REQUEST_ERROR,
  'Request is too large.': REQUEST_ERROR,
  'JSON required.': REQUEST_ERROR,
  'Invalid JSON.': REQUEST_ERROR,
  'Method not allowed.': REQUEST_ERROR,
  'Route not found.': REQUEST_ERROR,
  'Invalid password proof.': REQUEST_ERROR,
  'Invalid export pagination.': 'Calendar changed. Refresh and try again.',
};

const OAUTH_ERROR_FALLBACKS: Readonly<Record<string, string>> = {
  invalid_request: CONNECTION_REQUEST_INVALID,
  invalid_grant: CONNECTION_REQUEST_INVALID,
  unauthorized_client: 'Unknown app or invalid return URL.',
  unsupported_response_type: CONNECTION_REQUEST_INVALID,
  invalid_scope: 'Unsupported permission.',
  access_denied: CONNECTION_REQUEST_INVALID,
  server_error: REQUEST_ERROR,
  temporarily_unavailable: 'Could not connect to the server.',
};

export type ApiErrorCode = 'unauthorized' | 'conflict' | 'not_found' | 'http';

export function parseRetryAfterSeconds(header: string | null): number | undefined {
  const trimmed = header?.trim() ?? '';
  if (!trimmed) {
    return undefined;
  }
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      return undefined;
    }
    return Math.min(parsed, MAX_RETRY_AFTER_SECONDS);
  }
  if (!/^[A-Za-z]/.test(trimmed)) {
    return undefined;
  }
  const targetMs = Date.parse(trimmed);
  if (!Number.isFinite(targetMs)) {
    return undefined;
  }
  const deltaSeconds = Math.ceil((targetMs - Date.now()) / 1000);
  if (deltaSeconds <= 0) {
    return 0;
  }
  return Math.min(deltaSeconds, MAX_RETRY_AFTER_SECONDS);
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    message: string,
    status: number,
    retryAfterSeconds?: number,
    readonly applicationCode?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = classifyStatus(status);
    this.retryAfterSeconds =
      retryAfterSeconds !== undefined &&
      Number.isFinite(retryAfterSeconds) &&
      retryAfterSeconds >= 0
        ? Math.min(Math.ceil(retryAfterSeconds), MAX_RETRY_AFTER_SECONDS)
        : undefined;
  }
}

function classifyStatus(status: number): ApiErrorCode {
  if (status === 401 || status === 403) {
    return 'unauthorized';
  }
  if (status === 409) {
    return 'conflict';
  }
  if (status === 404) {
    return 'not_found';
  }
  return 'http';
}

export function isUnauthorizedError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code === 'unauthorized' &&
    error.applicationCode !== 'TELEGRAM_AUTH_REQUIRED' &&
    error.applicationCode !== 'RECENT_AUTH_REQUIRED'
  );
}

export function isConflictError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'conflict';
}

export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'not_found';
}

export function normalizeApiError(message: string, fallback = REQUEST_ERROR): string {
  const trimmed = message.trim();
  if (!trimmed) {
    return fallback;
  }
  if (trimmed.startsWith('Invalid request:')) {
    return REQUEST_ERROR;
  }
  if (Object.hasOwn(API_ERROR_ALIASES, trimmed)) {
    return API_ERROR_ALIASES[trimmed] ?? fallback;
  }
  if (Object.hasOwn(OAUTH_ERROR_FALLBACKS, trimmed)) {
    return OAUTH_ERROR_FALLBACKS[trimmed] ?? fallback;
  }
  return trimmed;
}

export function errorMessage(
  error: unknown,
  fallback = 'Could not connect to the server.',
): string {
  if (error instanceof ApiError) {
    return normalizeApiError(error.message, fallback);
  }
  if (
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    error instanceof z.ZodError ||
    (error instanceof DOMException && error.name === 'TimeoutError')
  ) {
    return fallback;
  }
  return error instanceof Error ? normalizeApiError(error.message, fallback) : fallback;
}

export function responseError(data: unknown, fallback: string): string {
  const parsed = errorBodySchema.safeParse(data);
  if (!parsed.success) {
    return fallback;
  }
  if (
    parsed.data.code === 'GUIDE_CHANGED' ||
    parsed.data.code === 'EVENT_CHANGED' ||
    parsed.data.code === 'EVENT_MISSING'
  ) {
    return applicationErrors.CALENDAR_CHANGED;
  }
  if (isApplicationCode(parsed.data.code)) {
    return applicationErrors[parsed.data.code];
  }
  const code = parsed.data.error.trim();
  const description = parsed.data.error_description?.trim();
  if (Object.hasOwn(OAUTH_ERROR_FALLBACKS, code)) {
    const codeFallback = OAUTH_ERROR_FALLBACKS[code] ?? fallback;
    return description ? normalizeApiError(description, codeFallback) : codeFallback;
  }
  if (
    parsed.data.code &&
    !Object.hasOwn(API_ERROR_ALIASES, code) &&
    !Object.values<string>(applicationErrors).includes(code)
  ) {
    return fallback;
  }
  return normalizeApiError(code, fallback);
}

export type ConditionalResult<T> =
  { changed: false } | { changed: true; data: T; etag: string | null };

export interface TransportOptions {
  method?: string | undefined;
  data?: unknown;
  headers?: HeadersInit | undefined;
  expectedAccount?: string | undefined;
  etag?: string | null | undefined;
  timeoutMs?: number | undefined;
  signal?: AbortSignal | undefined;
}

export interface JsonRequestOptions<T> extends TransportOptions {
  schema?: z.ZodType<T> | undefined;
  fallbackError?: string | undefined;
}

async function readJsonBody(response: Response, signal: AbortSignal): Promise<unknown> {
  if (response.status === 204 || response.status === 304) {
    return undefined;
  }
  try {
    return await response.json();
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    if (!response.ok && error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

function responseFailure(response: Response, data: unknown, fallbackError: string): ApiError {
  return new ApiError(
    responseError(data, fallbackError),
    response.status,
    parseRetryAfterSeconds(response.headers.get('Retry-After')),
    errorBodySchema.safeParse(data).data?.code,
  );
}

const renewalSchema = z.object({
  code: z.enum(['RECENT_AUTH_REQUIRED', 'TELEGRAM_AUTH_REQUIRED']),
});
const pendingSchema = z.object({ status: z.literal('approval_required') });

export async function fetchRawJson(
  path: string,
  options: TransportOptions = {},
): Promise<{ response: Response; data: unknown }> {
  let result = await sendJson(path, options);
  if (path === '/api/account/reauth') {
    return result;
  }
  const headers = new Headers(options.headers);
  let expectedAccount = options.expectedAccount;
  // A stale session and a separate channel approval may both be required.
  // Never replay an operation unless the server explicitly deferred it.
  for (let step = 0; step < 3; step++) {
    const renewal = renewalSchema.safeParse(result.data);
    const reauth = result.response.status === 401 && renewal.success;
    if (
      !reauth &&
      !(result.response.status === 202 && pendingSchema.safeParse(result.data).success)
    ) {
      break;
    }
    if (reauth) {
      result = await sendJson('/api/account/reauth', {
        method: 'POST',
        data: { method: renewal.data.code === 'TELEGRAM_AUTH_REQUIRED' ? 'telegram' : 'default' },
        expectedAccount,
        signal: options.signal,
      });
      if (!result.response.ok) {
        return result;
      }
    }
    const challenge = promptSchema.parse(result.data);
    if (expectedAccount && expectedAccount !== challenge.account) {
      throw new ApiError('The signed-in account changed. Refresh and try again.', 409);
    }
    expectedAccount = challenge.account;
    if (challenge.channel === 'email') {
      headers.set('Daymerit-Approval', challenge.challenge);
      await promptForApproval(challenge, options.signal, async (code, signal) => {
        headers.set('Daymerit-Code', code);
        result = await sendJson(path, { ...options, headers, expectedAccount, signal });
        if (result.response.ok) {
          return true;
        }
        const failure = responseFailure(result.response, result.data, SAVE_ERROR);
        if (failure.status === 429 && failure.applicationCode === 'RATE_LIMITED') {
          // Only offer another attempt with this code while it will still be valid.
          const retryAt = Date.now() + (failure.retryAfterSeconds ?? 0) * 1000;
          if (!challenge.expiresAt || retryAt < challenge.expiresAt) {
            throw failure;
          }
        }
        return failure.applicationCode !== 'INVALID_APPROVAL_CODE';
      });
      continue;
    }
    await promptForApproval(challenge, options.signal);
    options.signal?.throwIfAborted();
    if (
      !reauth &&
      (challenge.channel === 'telegram' ||
        challenge.channel === 'whatsapp' ||
        challenge.channel === 'discord')
    ) {
      headers.set('Daymerit-Approval', challenge.challenge);
    }
    result = await sendJson(path, { ...options, headers, expectedAccount });
  }
  if (result.response.status === 202 && pendingSchema.safeParse(result.data).success) {
    throw new ApiError(REQUEST_ERROR, 409);
  }
  return result;
}

async function sendJson(
  path: string,
  {
    method = 'GET',
    data,
    headers,
    expectedAccount,
    etag,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal,
  }: TransportOptions = {},
): Promise<{ response: Response; data: unknown }> {
  const requestHeaders = new Headers(headers);
  if (expectedAccount !== undefined) {
    requestHeaders.set(ACCOUNT_PRECONDITION_HEADER, expectedAccount);
  }
  if (etag && !requestHeaders.has('If-None-Match')) {
    requestHeaders.set('If-None-Match', etag);
  }
  if (data !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const response = await fetch(path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: requestHeaders,
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    signal: requestSignal,
  });
  return { response, data: await readJsonBody(response, requestSignal) };
}

export function requestJson<T>(
  path: string,
  options: JsonRequestOptions<T> & { schema: z.ZodType<T> },
): Promise<T>;
export function requestJson(
  path: string,
  options?: Omit<JsonRequestOptions<unknown>, 'schema'>,
): Promise<unknown>;
export async function requestJson(
  path: string,
  { schema, fallbackError = SAVE_ERROR, ...transport }: JsonRequestOptions<unknown> = {},
): Promise<unknown> {
  const { response, data } = await fetchRawJson(path, transport);
  if (!response.ok) {
    throw responseFailure(response, data, fallbackError);
  }
  return schema ? schema.parse(data) : data;
}

export async function requestConditionalJson<T>(
  path: string,
  {
    schema,
    fallbackError = 'Could not load activities.',
    ...transport
  }: JsonRequestOptions<T> & { schema: z.ZodType<T> },
): Promise<ConditionalResult<T>> {
  const { response, data } = await fetchRawJson(path, transport);
  if (response.status === 304) {
    return { changed: false };
  }
  if (!response.ok) {
    throw responseFailure(response, data, fallbackError);
  }
  return {
    changed: true,
    data: schema.parse(data),
    etag: response.headers.get('ETag'),
  };
}

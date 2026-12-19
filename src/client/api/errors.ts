import {
  applicationErrors,
  isApplicationCode,
  type ApplicationCode,
} from '../../shared/api-errors.js';
import * as z from 'zod';
const MAX_RETRY_AFTER_SECONDS = 3600;
export const SAVE_ERROR = 'Could not save your changes. Please try again.';
export const REQUEST_ERROR = 'Could not process the request.';
const CONNECTION_REQUEST_INVALID = 'This connection request is invalid or has expired.';
const errorBodySchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});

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
    readonly applicationCode?: ApplicationCode,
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
    error.applicationCode !== 'RECENT_AUTH_REQUIRED'
  );
}

export function isConflictError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'conflict';
}

export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiError && error.code === 'not_found';
}

export function errorMessage(
  error: unknown,
  fallback = 'Could not connect to the server.',
): string {
  if (error instanceof ApiError) {
    return error.message || fallback;
  }
  if (
    error instanceof TypeError ||
    error instanceof SyntaxError ||
    error instanceof z.ZodError ||
    (error instanceof DOMException && error.name === 'TimeoutError')
  ) {
    return fallback;
  }
  return error instanceof Error ? error.message || fallback : fallback;
}

function parseFailure(data: unknown, fallback: string) {
  const body = errorBodySchema.safeParse(data).data;
  if (!body) {
    return { message: fallback };
  }
  const { code, error } = body;
  if (isApplicationCode(code)) {
    const changed =
      code === 'GUIDE_CHANGED' || code === 'EVENT_CHANGED' || code === 'EVENT_MISSING';
    return {
      code,
      message: changed ? applicationErrors.CALENDAR_CHANGED : applicationErrors[code],
    };
  }
  // An external OAuth error identifier is meaningful. Diagnostic prose never is.
  if (code === undefined && Object.hasOwn(OAUTH_ERROR_FALLBACKS, error)) {
    return { message: OAUTH_ERROR_FALLBACKS[error] ?? fallback };
  }
  return { message: fallback };
}

export function responseError(data: unknown, fallback: string): string {
  return parseFailure(data, fallback).message;
}

export function responseFailure(
  response: Response,
  data: unknown,
  fallbackError: string,
): ApiError {
  const failure = parseFailure(data, fallbackError);
  return new ApiError(
    failure.message,
    response.status,
    parseRetryAfterSeconds(response.headers.get('Retry-After')),
    failure.code,
  );
}

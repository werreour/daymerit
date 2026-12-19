import type * as z from 'zod';
import { ACCOUNT_PRECONDITION_HEADER } from '../../shared/config.js';
import { withApprovals } from './approval-flow.js';
import { responseFailure, SAVE_ERROR } from './errors.js';
export {
  ApiError,
  errorMessage,
  isConflictError,
  isNotFoundError,
  isUnauthorizedError,
  parseRetryAfterSeconds,
  responseError,
} from './errors.js';

const DEFAULT_TIMEOUT_MS = 15_000;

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

export function fetchRawJson(
  path: string,
  options: TransportOptions = {},
  approvals?: import('./approval.js').ApprovalCoordinator,
) {
  return withApprovals(sendJson, path, options, approvals);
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
  const body = await readJsonBody(response, requestSignal);
  requestSignal.throwIfAborted();
  return { response, data: body };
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

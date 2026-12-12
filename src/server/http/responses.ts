import { readBoundedBytes } from '../core/bytes.js';
import { HttpError, fail } from '../../shared/errors.js';
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('Object required.');
  }
  return value as Record<string, unknown>;
}
function privateHeaders(initial: HeadersInit = {}): Headers {
  const headers = new Headers(initial);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  return headers;
}

export const json = (value: unknown, status = 200, headers: HeadersInit = {}): Response =>
  Response.json(value, { status, headers: privateHeaders(headers) });

export function privateResponse(response: Response): Response {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: privateHeaders(response.headers),
  });
}

export async function readText(request: Request, maximum = 150_000): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) {
    fail('Request body required.');
  }
  const bytes = await readBoundedBytes(
    reader,
    maximum,
    () => new HttpError('Request is too large.', 413),
  );
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('Invalid JSON.', 400);
  }
}
export async function readBody(
  request: Request,
  maximum = 150_000,
): Promise<Record<string, unknown>> {
  const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') {
    fail('JSON required.', 415);
  }
  const content = await readText(request, maximum);
  try {
    return object(JSON.parse(content));
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    fail('Invalid JSON.');
  }
}

export function notModified(etag: string): Response {
  return new Response(null, {
    status: 304,
    headers: privateHeaders({ ETag: etag }),
  });
}

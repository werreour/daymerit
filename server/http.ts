export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
export function fail(message: string, status = 400): never {
  throw new HttpError(message, status);
}
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed.';
}
export function errorStatus(error: unknown): number {
  return error instanceof HttpError ? error.status : 500;
}
export const timestamp = () => Math.floor(Date.now() / 1000);
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Object required.');
  return value as Record<string, unknown>;
}
export function text(value: unknown, maximum: number, label = 'Text'): string {
  if (typeof value !== 'string' || value.length > maximum) fail(label + ' is invalid.');
  return value;
}
export const json = (value: unknown, status = 200, headers: HeadersInit = {}): Response => {
  const result = new Headers(headers);
  result.set('Cache-Control', 'no-store');
  result.set('X-Content-Type-Options', 'nosniff');
  result.set('Referrer-Policy', 'no-referrer');
  return Response.json(value, { status, headers: result });
};
export async function readText(request: Request, maximum = 150_000): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) fail('Request body required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > maximum) {
      await reader.cancel();
      fail('Request is too large.', 413);
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}
export async function readBody(
  request: Request,
  maximum = 150_000,
): Promise<Record<string, unknown>> {
  if (!request.headers.get('Content-Type')?.startsWith('application/json'))
    fail('JSON required.', 415);
  const content = await readText(request, maximum);
  try {
    return object(JSON.parse(content));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    fail('Invalid JSON.');
  }
}

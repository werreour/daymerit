import type { z } from 'zod';

export const MAX_CURSOR_LENGTH = 256;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function encodeCursor(payload: Record<string, unknown>): string {
  const bytes = encoder.encode(JSON.stringify(payload));
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  const encoded = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  if (encoded.length > MAX_CURSOR_LENGTH) {
    throw Error('Encoded cursor exceeds maximum length.');
  }
  return encoded;
}

export function decodeCursor<T extends Record<string, unknown>>(
  value: string,
  schema: z.ZodType<T>,
): T | null {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(value) || value.length % 4 === 1) {
    return null;
  }
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const parsed: unknown = JSON.parse(decoder.decode(bytes));
    const result = schema.safeParse(parsed);
    if (!result.success || encodeCursor(result.data) !== value) {
      return null;
    }
    return result.data;
  } catch {
    return null;
  }
}

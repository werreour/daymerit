import type { ZodType } from 'zod';

export function readQueued<T>(schema: ZodType<T>, payload: string) {
  try {
    const parsed = schema.safeParse(JSON.parse(payload));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

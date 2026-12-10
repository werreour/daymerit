import { z } from 'zod';
import { fail } from './errors.js';
import { jsonUtf8Bytes } from './text.js';
import { isValidTimeZone, timeZoneSchema } from './time-zone.js';

export { isValidTimeZone, timeZoneSchema };
export const rule = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  title: z.string().trim().min(1).max(2000),
  unit: z.string().trim().min(1).max(2000),
  criteria: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .describe(
      'Markdown scoring criteria in the existing guide language, or the user preferred language for a new guide, unless the user explicitly asks for another language or multilingual format. Preserve formatting when editing.',
    ),
  points: z.union([
    z.int().min(-999).max(999),
    z
      .strictObject({ min: z.int().min(-999).max(999), max: z.int().min(-999).max(999) })
      .refine((v) => v.min <= v.max),
  ]),
});
const baseGuide = z
  .strictObject({
    notes: z
      .string()
      .max(20000)
      .describe(
        'Markdown general scoring instructions, shown above all rules. Keep the existing guide language, or use the user preferred language for a new guide, unless the user explicitly asks for another language or multilingual format, and preserve unrelated instructions.',
      ),
    rules: z.array(rule).max(200),
  })
  .refine((v) => new Set(v.rules.map((r) => r.id)).size === v.rules.length);
// Existing stored rows may predate the UTF-8 byte cap; reads accept the legacy UTF-16 limit.
export const storedGuide = baseGuide.refine((v) => JSON.stringify(v).length <= 60000);
export const guide = baseGuide.refine((v) => jsonUtf8Bytes(v) <= 60000);
export const eventFields = {
  date: z.iso.date().refine((v) => !v.startsWith('0000')),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  title: z.string().trim().min(1).max(300),
  points: z.int().min(-999).max(999),
  context: z.string().max(50000),
  description: z.string().max(50000),
};
export const eventInput = z.object(eventFields);
export type EventInput = z.infer<typeof eventInput>;
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    fail(`Invalid request: ${result.error.issues[0]?.message || 'validation failed'}`);
  }
  return result.data;
}
export function text(value: unknown, maximum: number, label = 'Text'): string {
  if (typeof value !== 'string' || value.length > maximum) {
    fail(`${label} is invalid.`);
  }
  return value;
}

export type Rule = z.infer<typeof rule>;
export type Guide = z.infer<typeof guide> & { version?: number; updatedAt?: string };

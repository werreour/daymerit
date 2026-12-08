import { z } from 'zod';
import { fail } from './errors.js';
export const rule = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  title: z.string().trim().min(1).max(2000),
  unit: z.string().trim().min(1).max(2000),
  criteria: z.string().trim().min(1).max(2000),
  points: z.union([
    z.int().min(-999).max(999),
    z
      .strictObject({ min: z.int().min(-999).max(999), max: z.int().min(-999).max(999) })
      .refine((v) => v.min <= v.max),
  ]),
});
export const guide = z
  .strictObject({ notes: z.string().max(20000), rules: z.array(rule).max(200) })
  .refine((v) => new Set(v.rules.map((r) => r.id)).size === v.rules.length)
  .refine((v) => JSON.stringify(v).length <= 60000);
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
  if (!result.success)
    fail('Invalid request: ' + (result.error.issues[0]?.message || 'validation failed'));
  return result.data;
}
export function integer(value: unknown, label = 'Version'): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail(label + ' must be an integer.');
  return value;
}
export const botArguments = z.strictObject({
  from: z.string().optional(),
  to: z.string().optional(),
  query: z.string().max(500).optional(),
  id: z.string().optional(),
  version: z.number().optional(),
  document: guide.optional(),
  rubricVersion: z.number().optional(),
  ruleId: z.string().optional(),
  quantity: z.number().optional(),
  unitPoints: z.number().nullable().optional(),
  scoreReason: z.string().nullable().optional(),
  date: z.string().optional(),
  time: z.string().optional(),
  title: z.string().optional(),
  context: z.string().optional(),
  description: z.string().optional(),
  changes: z.strictObject(eventFields).partial().optional(),
});
export const botInput = z.object({
  userId: z.string(),
  language: z.string().optional(),
  id: z.string().optional(),
  chatId: z.union([z.string(), z.number()]).optional(),
  text: z.string().optional(),
  threadId: z.string().nullable().optional(),
  summary: z.string().optional(),
  state: z.array(z.unknown()).optional(),
  reply: z.string().optional(),
  delivered: z.boolean().optional(),
  memorySaved: z.boolean().optional(),
  turnId: z.string().optional(),
  callId: z.string().optional(),
  name: z.string().optional(),
  args: botArguments.optional(),
});

export type Rule = z.infer<typeof rule>;
export type Guide = z.infer<typeof guide> & { version?: number; updatedAt?: string };

// Per-tool allowlists reject irrelevant fields as well as identity selectors.
export const botToolSchemas: Record<string, z.ZodType> = {
  read_rubric: z.strictObject({}),
  update_rubric: botArguments.pick({ version: true, document: true }),
  find_events: botArguments.pick({ from: true, to: true, query: true }),
  add_event: botArguments.pick({
    date: true,
    time: true,
    title: true,
    context: true,
    description: true,
    ruleId: true,
    rubricVersion: true,
    quantity: true,
    unitPoints: true,
    scoreReason: true,
  }),
  edit_event: botArguments.pick({ id: true, version: true, changes: true }),
  delete_event: botArguments.pick({ id: true, version: true }),
};

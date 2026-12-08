import { z } from 'zod';
import { eventInput, guide } from '../shared/schemas.js';
export const profileSchema = z.object({
  id: z.string(),
  language: z.string(),
  created_at: z.string(),
  email: z.string().nullable(),
  emailVerified: z.boolean(),
  telegram: z.object({ id: z.string() }).nullable(),
  whatsapp: z.object({ implemented: z.literal(false), linked: z.literal(false) }),
});
export const activitiesSchema = z.object({
  nextCursor: z.number().nullable().optional(),
  snapshot: z.number().optional(),
  events: z.array(
    eventInput.extend({
      id: z.string(),
      version: z.number(),
      user_id: z.string(),
      created_at: z.string(),
      updated_at: z.string(),
    }),
  ),
});
export const guideSchema = z.object({
  notes: guide.shape.notes,
  rules: guide.shape.rules,
  version: z.number(),
  updatedAt: z.string(),
});
export async function api(path: string, method = 'GET', data?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const result: unknown = await response.json();
  if (!response.ok) {
    const parsed = z.object({ error: z.string() }).safeParse(result);
    throw Error(
      parsed.success ? parsed.data.error : 'Could not save your changes. Please try again.',
    );
  }
  return result;
}

export type Profile = z.infer<typeof profileSchema>;
export type Activity = z.infer<typeof activitiesSchema>['events'][number];

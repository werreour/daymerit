import { z } from 'zod';
import { guide } from '../../shared/schemas.js';
export const modelItem = z.looseObject({
  type: z.string().optional(),
  role: z.string().optional(),
  content: z
    .union([z.string(), z.array(z.looseObject({ type: z.string(), text: z.string().optional() }))])
    .optional(),
  call_id: z.string().optional(),
  name: z.string().optional(),
  arguments: z.string().optional(),
  output: z.string().optional(),
});
export type ModelItem = z.infer<typeof modelItem>;
export const modelResponse = z.looseObject({
  output: z.array(modelItem).default([]),
  status: z.string().optional(),
  incomplete_details: z.object({ reason: z.string().optional() }).nullable().optional(),
});
export type ModelResponse = z.infer<typeof modelResponse>;
export const routeSchema = z.object({
  inScope: z.boolean(),
  threadId: z.string().nullable(),
  language: z.string().max(50),
});
export type Routing = z.infer<typeof routeSchema>;
export const turnSchema = z.looseObject({
  id: z.string(),
  state: z.array(modelItem),
  routing: routeSchema.partial().nullable().optional(),
  thread_id: z.string().nullable().optional(),
  reply: z.string().nullable().optional(),
  delivered: z.number(),
  memory_saved: z.number(),
});
export const threadSchema = z.looseObject({
  id: z.string(),
  language: z.string().default('en'),
  summary: z.string().nullable().default(''),
});
export const openedSchema = z.object({
  turn: turnSchema,
  threads: z.array(threadSchema),
  recent: z.array(z.object({ user_text: z.string(), reply: z.string() })),
  rubric: guide.extend({ version: z.number() }),
  profile: z.object({ language: z.string() }).optional(),
});
export const routedSchema = z.object({
  thread: threadSchema,
  history: z.array(z.object({ user_text: z.string(), reply: z.string() })),
});
export type Backend = (path: string, data: Record<string, unknown>) => Promise<unknown>;
export interface Ai {
  respond(options: Record<string, unknown>): Promise<ModelResponse>;
  route(input: {
    threads: z.infer<typeof threadSchema>[];
    recent: { user_text: string; reply: string }[];
    message: string;
    preferredLanguage: string;
  }): Promise<Routing>;
  summarize(previous: string | null, current: ModelItem[], reply: string): Promise<string>;
}

import { isoDateSchema } from '../../../shared/calendar-api.js';
import { pointTargetSchema } from '../../../shared/targets.js';
import { z } from 'zod';
import type { Guide } from '../../../shared/schemas.js';

export const changeClaims = z.array(
  z.enum([
    'add_event',
    'edit_event',
    'delete_event',
    'update_rubric',
    'set_point_target',
    'set_timezone',
  ]),
);
export const confirmedChanges = changeClaims.describe(
  'For confirmation list each change that message says was saved, one per successful individual operation, including batch items. Use [] when confirmation is null.',
);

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

export const recapSchema = z.strictObject({
  period: z.union([pointTargetSchema.shape.period, z.int().min(1).max(31)]),
  date: isoDateSchema,
});

export const routeSchema = z.object({
  productHelp: z.boolean().optional(),
  calendarLookup: z.boolean().optional(),
  inScope: z.boolean(),
  threadId: z.string().nullable(),
  language: z
    .string()
    .max(50)
    .transform((value) => value.replace(/[\r\n]+/g, ' ').trim() || 'English'),
});
export type Routing = z.infer<typeof routeSchema>;

export const partialRouteSchema = routeSchema.partial();
export type PartialRouting = z.infer<typeof partialRouteSchema>;

export interface BotTurn {
  id: string;
  state: ModelItem[];
  routing?: PartialRouting | null | undefined;
  thread_id?: string | null | undefined;
  reply?: string | null | undefined;
  delivered: number;
  memory_saved: number;
}

export interface BotThread {
  id: string;
  language: string;
  summary: string | null;
}

export interface OpenedTurn {
  target?: import('../../../shared/targets.js').TargetSettings;
  turn: BotTurn;
  threads: BotThread[];
  recent: { user_text: string; reply: string }[];
  rubric: Guide & { version: number };
  profile?:
    | {
        calendar_format?: import('../../../shared/calendar-format.js').CalendarFormat;
        language: string;
        time_zone?: string | null | undefined;
      }
    | undefined;
}

export interface RoutedTurn {
  thread: BotThread;
  history: { user_text: string; reply: string }[];
}

export const introductionIntent = z.strictObject({
  intent: z.enum(['confirm', 'amend', 'cancel', 'replace', 'clarify']),
});
export type ClassifyIntroduction = (
  reply: string,
) => Promise<z.infer<typeof introductionIntent>['intent']>;

export interface IntroductionAi {
  hasIntroductionTask: (message: string, previousReply?: string) => Promise<boolean>;
  classifyIntroduction: ClassifyIntroduction;
}

export interface Ai {
  respond(
    options: Record<string, unknown>,
    mode?: 'messenger',
  ): Promise<ModelResponse & { claimedChanges?: string[] }>;
  route(input: {
    threads: BotThread[];
    recent: { user_text: string; reply: string }[];
    message: string;
    preferredLanguage: string;
  }): Promise<Routing>;
  summarize(previous: string | null, current: ModelItem[], reply: string): Promise<string>;
}

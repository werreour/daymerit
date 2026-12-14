import { z } from 'zod';
import { eventCursorSchema, isoDateSchema } from '../../../shared/calendar-api.js';
import { eventFields, guide, type EventInput } from '../../../shared/schemas.js';
import { timeZoneSchema } from '../../../shared/time-zone.js';
import { pointTargetSchema } from '../../../shared/targets.js';
import { BOT_FIND_EVENTS_RANGE_MAX_LIMIT } from '../../models/bot.js';

// Grok strict schemas require every advertised property; optional model fields accept null and normalize to undefined.
function optionalModelField<T extends z.ZodType>(schema: T) {
  return schema
    .nullable()
    .optional()
    .transform((value) => (value === null ? undefined : value));
}

const editChangesSchema = z
  .strictObject({
    date: optionalModelField(eventFields.date),
    time: optionalModelField(eventFields.time),
    title: optionalModelField(eventFields.title),
    points: optionalModelField(eventFields.points),
    context: optionalModelField(eventFields.context),
    description: optionalModelField(eventFields.description),
  })
  .transform(
    (input) =>
      Object.fromEntries(
        Object.entries(input).filter(([, value]) => value !== undefined),
      ) as Partial<EventInput>,
  );

export interface BotTurnPayload {
  id: string;
  chatId: string;
  text: string;
}

export interface BotRoutePayload {
  productHelp?: boolean | undefined;
  id: string;
  threadId?: string | null | undefined;
  language: string;
}

export interface BotSummaryPayload {
  id: string;
  summary: string;
}

export interface BotStatePayload {
  id: string;
  state: unknown[];
  reply?: string | undefined;
  delivered?: boolean | undefined;
  memorySaved?: boolean | undefined;
}

function defineBotTool<Name extends string, Schema extends z.ZodType>(
  name: Name,
  description: string,
  schema: Schema,
) {
  return {
    name,
    description,
    schema,
    callSchema: z.strictObject({
      turnId: z.string().min(1),
      callId: z.string().min(1).max(200),
      name: z.literal(name),
      args: schema,
    }),
  };
}

const readRubricTool = defineBotTool(
  'read_rubric',
  'Read the current authoritative scoring document and its version.',
  z.strictObject({}),
);

const updateRubricTool = defineBotTool(
  'update_rubric',
  'Replace the scoring document only when the owner asks to establish or change scoring. Preserve the existing guide language, or use the account preferred language for an empty guide, unless the owner explicitly instructs another language or a multilingual format. Preserve unrelated rules. Does not rescore existing events.',
  z.strictObject({
    version: z.int().positive(),
    document: guide,
  }),
);

const findEventsTool = defineBotTool(
  'find_events',
  'Find existing events ordered newest first before editing, deleting, reviewing, or reflecting on history. Dates are inclusive YYYY-MM-DD. Defaults to 20 matches per call; pass limit up to 200 when both from and to are provided and span at most 36 inclusive days (ranges over 36 days or without both bounds stay capped at 20). Returns totalPoints, snapshot, nextCursor, partial, and scanned metadata. Non-empty text queries default to a recent 90-day window when from is omitted and scan at most 200 indexed candidates per call. When partial is true and nextCursor is non-null, pass cursor, snapshot, and searchedRange.from/to to continue scanning older events.',
  z.strictObject({
    from: optionalModelField(isoDateSchema),
    to: optionalModelField(isoDateSchema),
    query: optionalModelField(z.string().max(500)),
    limit: optionalModelField(z.int().min(1).max(BOT_FIND_EVENTS_RANGE_MAX_LIMIT)),
    cursor: optionalModelField(eventCursorSchema),
    snapshot: optionalModelField(z.int().positive()),
  }),
);

const addEventTool = defineBotTool(
  'add_event',
  'Record an event using a current rubric rule. Backend computes points = selected unit value × quantity. For a fixed rule pass null for unitPoints and scoreReason. For a range rule choose integer unitPoints between points.min and points.max using its criteria and include a scoreReason; ask if necessary details are missing. Write the event title, context, description and scoreReason in the existing language of the scoring guide and existing events, or in the account preferred language when starting fresh, unless the owner explicitly instructs another language or a multilingual format. Date and time use the owner’s configured account time zone (or the updated timeZone and currentLocalDateTime returned by set_timezone in this turn). If no time zone is configured yet, ask for the owner’s time zone or city and save it with set_timezone before resolving relative dates or current time. Ask for a scoring rule if none fits.',
  z.strictObject({
    title: eventFields.title,
    date: eventFields.date,
    time: eventFields.time,
    context: eventFields.context,
    description: eventFields.description,
    ruleId: z.string().min(1),
    rubricVersion: z.int().positive(),
    quantity: z.number(),
    unitPoints: optionalModelField(z.int()),
    scoreReason: optionalModelField(z.string().max(2000)),
  }),
);

const editEventTool = defineBotTool(
  'edit_event',
  'Edit a specific event only at the owner request. First find it. Points may be changed only if explicitly requested or recalculated using an applicable rubric rule. Preserve the event’s existing language unless the owner explicitly asks to change it or keep it multilingual. Preserve fields not requested.',
  z.strictObject({
    id: z.string().min(1),
    version: z.int().positive(),
    changes: editChangesSchema,
  }),
);

const deleteEventTool = defineBotTool(
  'delete_event',
  'Delete one clearly identified event only when the owner asks. First find it. If ambiguous, ask.',
  z.strictObject({
    id: z.string().min(1),
    version: z.int().positive(),
  }),
);

const setTimeZoneTool = defineBotTool(
  'set_timezone',
  'Save the owner’s IANA time zone (for example America/New_York, Europe/Berlin, Asia/Tokyo, or UTC) on their account when they share their time zone or city, or ask to change it. Returns the saved timeZone and currentLocalDateTime; use that updated local datetime for any activity recorded later in the same turn.',
  z.strictObject({
    timeZone: timeZoneSchema,
  }),
);
const setTargetTool = defineBotTool(
  'set_point_target',
  'Set the owner point target only when they choose or confirm a value. Choose one period (day, week, month); other periods are proportional and respect month lengths. Even explicitly saving 20 per day clears usesDefaultTarget. Do not silently accept the default for the owner.',
  pointTargetSchema,
);

const botToolList = [
  readRubricTool,
  updateRubricTool,
  findEventsTool,
  addEventTool,
  editEventTool,
  deleteEventTool,
  setTimeZoneTool,
  setTargetTool,
] as const;

export const botToolCallSchema = z.discriminatedUnion('name', [
  readRubricTool.callSchema,
  updateRubricTool.callSchema,
  findEventsTool.callSchema,
  addEventTool.callSchema,
  editEventTool.callSchema,
  deleteEventTool.callSchema,
  setTimeZoneTool.callSchema,
  setTargetTool.callSchema,
]);
export type BotToolCall = z.infer<typeof botToolCallSchema>;

export interface ModelToolParameters extends Record<string, unknown> {
  type: 'object';
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: false;
}

const modelParametersSchema = z.looseObject({
  type: z.literal('object'),
  properties: z.record(z.string(), z.unknown()),
  required: z.array(z.string()),
  additionalProperties: z.literal(false),
});

export function toStrictJsonSchema(schema: z.ZodType): ModelToolParameters {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
    override({ jsonSchema }) {
      if (jsonSchema.type === 'object' && jsonSchema.properties) {
        jsonSchema.required = Object.keys(jsonSchema.properties);
        jsonSchema.additionalProperties = false;
      }
    },
  });
  return modelParametersSchema.parse(parameters);
}

export const advertisedBotTools = botToolList.map(({ name, description, schema }) => ({
  type: 'function' as const,
  name,
  description,
  parameters: toStrictJsonSchema(schema),
}));

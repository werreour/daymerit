import { periodStats } from './period-stats.js';
import { fail } from '../../../shared/errors.js';
import type { Guide } from '../../../shared/schemas.js';
import { scoreForRule } from '../../../shared/rubric.js';
import { formatDateTimeInZone } from '../../../shared/time-zone.js';
import { validateActivity } from '../../core/calendar-input.js';
import { hash } from '../../core/crypto.js';
import type { Activity } from '../../core/types.js';
import type { BotStore, WritePlan } from '../../models/bot.js';
import { jsonUtf8Bytes, MAX_RUBRIC_TOOL_OUTPUT_BYTES } from './state-budget.js';
import type { BotToolCall } from './tool-definitions.js';

type WriteToolCall = Exclude<BotToolCall, { name: 'read_rubric' | 'find_events' | 'period_stats' }>;

async function requireOwnedActivity(
  store: BotStore,
  id: string,
  version: number,
): Promise<Activity> {
  const existing = await store.readActivity(id);
  if (!existing) {
    fail('Event not found.', 404);
  }
  if (existing.version !== version) {
    fail('Event changed. Read it again.', 409);
  }
  return existing;
}

function planUpdateRubric(
  store: BotStore,
  args: Extract<BotToolCall, { name: 'update_rubric' }>['args'],
): WritePlan {
  return {
    mutation: store.updateGuideStatement(args.document, args.version),
    result: { version: args.version + 1, ruleCount: args.document.rules.length },
  };
}

type AddEventArgs = Extract<BotToolCall, { name: 'add_event' }>['args'];

function eventScore(args: AddEventArgs, rules: Guide['rules']) {
  if (args.ruleId === null) {
    if (
      args.oneOffPoints === undefined ||
      args.quantity !== 1 ||
      args.unitPoints !== undefined ||
      args.scoreReason !== undefined
    ) {
      fail('A one-off event requires a single confirmed total and no rule fields.');
    }
    return { points: args.oneOffPoints, rule: null };
  }
  if (args.oneOffPoints !== undefined) {
    fail('Choose either a rule or a one-off score.');
  }
  const rule = rules.find(({ id }) => id === args.ruleId);
  if (!rule) {
    fail('No matching rule. Ask the owner about a one-off score or a new rule.');
  }
  return {
    points: scoreForRule(rule, args.quantity, args.unitPoints, args.scoreReason),
    rule: rule.title,
  };
}

async function planAddEvent(
  store: BotStore,
  args: AddEventArgs,
  operationId: string,
): Promise<WritePlan> {
  const currentGuide = await store.readGuide();
  if (currentGuide.version !== args.rubricVersion) {
    fail('Scoring guide changed. Read it again.', 409);
  }
  const { points, rule } = eventScore(args, currentGuide.rules);
  const context = [args.context, args.scoreReason ? `Scoring: ${args.scoreReason}` : '']
    .filter(Boolean)
    .join('\n\n');
  const data = validateActivity({
    date: args.date,
    time: args.time,
    title: args.title,
    points,
    context,
    description: args.description,
  });
  const id = `tg-${operationId}`;
  return {
    addition: true,
    mutation: store.insertActivityForGuideStatement(id, data, currentGuide.version),
    result: {
      event: {
        id,
        title: data.title,
        date: data.date,
        time: data.time,
        points: data.points,
        version: 1,
      },
      rule,
      quantity: args.quantity,
    },
  };
}

async function planEditEvent(
  store: BotStore,
  args: Extract<BotToolCall, { name: 'edit_event' }>['args'],
): Promise<WritePlan> {
  const existing = await requireOwnedActivity(store, args.id, args.version);
  const data = validateActivity({ ...existing, ...args.changes });
  return {
    mutation: store.updateActivityStatement(args.id, args.version, data),
    result: {
      event: {
        id: existing.id,
        title: data.title,
        date: data.date,
        time: data.time,
        points: data.points,
        version: args.version + 1,
      },
      previousDate: existing.date,
    },
  };
}

async function planDeleteEvent(
  store: BotStore,
  args: Extract<BotToolCall, { name: 'delete_event' }>['args'],
): Promise<WritePlan> {
  const existing = await requireOwnedActivity(store, args.id, args.version);
  return {
    mutation: store.deleteActivityStatement(args.id, args.version),
    result: {
      deleted: {
        id: existing.id,
        date: existing.date,
        title: existing.title,
        points: existing.points,
      },
    },
  };
}

function planSetTimeZone(
  store: BotStore,
  args: Extract<BotToolCall, { name: 'set_timezone' }>['args'],
): WritePlan {
  const currentLocalDateTime = formatDateTimeInZone(new Date(), args.timeZone);
  return {
    mutation: store.updateTimeZoneStatement(args.timeZone),
    result: { timeZone: args.timeZone, currentLocalDateTime },
  };
}

function buildWritePlan(
  store: BotStore,
  call: WriteToolCall,
  operationId: string,
): Promise<WritePlan> | WritePlan {
  switch (call.name) {
    case 'update_rubric':
      return planUpdateRubric(store, call.args);
    case 'add_event':
      return planAddEvent(store, call.args, operationId);
    case 'edit_event':
      return planEditEvent(store, call.args);
    case 'delete_event':
      return planDeleteEvent(store, call.args);
    case 'set_timezone':
      return planSetTimeZone(store, call.args);
    case 'set_point_target':
      return {
        mutation: store.updateTargetStatement(call.args),
        result: { ...call.args, usesDefaultTarget: false },
      };
  }
}

export async function executeBotTool(store: BotStore, call: BotToolCall): Promise<unknown> {
  const turn = await store.readTurn(call.turnId);
  if (!turn || turn.reply) {
    fail('Request is already complete or was not found.', 409);
  }
  if (call.name === 'read_rubric') {
    const document = await store.readGuide();
    if (jsonUtf8Bytes(document) > MAX_RUBRIC_TOOL_OUTPUT_BYTES) {
      fail(
        'Scoring guide is too large for Telegram tools. Review it in the web app and shorten it via MCP before editing it here.',
        413,
      );
    }
    return document;
  }
  if (call.name === 'find_events' || call.name === 'period_stats') {
    const result =
      call.name === 'find_events'
        ? await store.findActivities(call.args)
        : await periodStats(store, call.args.period, call.args.date);
    await store.usage.record('read');
    return result;
  }
  const operationId = await hash(`${call.turnId}:${call.callId}`);
  const argumentsText = store.operationArguments(call.name, call.args);
  const previous = await store.readOperation(operationId);
  if (previous) {
    if (previous.arguments !== argumentsText) {
      fail('Conflicting repeated tool call.', 409);
    }
    return JSON.parse(previous.result) as unknown;
  }
  const plan = await buildWritePlan(store, call, operationId);
  return store.commitOperation(operationId, argumentsText, plan, call.turnId);
}

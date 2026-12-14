import { dayReviewPath, RUBRIC_PATH, SETTINGS_PATH } from '../../../shared/app-routes.js';
import { DEFAULT_PUBLIC_URL } from '../../../shared/config.js';
import { parse } from '../../../shared/schemas.js';
import { sliceSafe } from '../../../shared/text.js';
import type { Ai, ModelItem, OpenedTurn, RoutedTurn, Routing } from './ai-types.js';
import { routeSchema } from './ai-types.js';
import { botText, scopeReply } from './language.js';
import type { BotService } from './service.js';
import {
  BotExecutionLimitError,
  compactTurnState,
  isReadOnlyTool,
  jsonUtf8Bytes,
  MAX_MODEL_OUTPUT_BYTES,
  MAX_TURN_STATE_BYTES,
  serializeToolOutput,
  WRITE_RECEIPT_BYTES,
} from './state-budget.js';
import { botToolCallSchema } from './tool-definitions.js';
import {
  createXai,
  DEFAULT_XAI_MODEL,
  DEFAULT_XAI_ROUTER_MODEL,
  outputText,
  systemPrompt,
  tools,
} from './xai.js';

export { BotExecutionLimitError, createXai, DEFAULT_XAI_MODEL, DEFAULT_XAI_ROUTER_MODEL, tools };

export class PostDeliveryError extends Error {
  readonly delivered: ScoringMessageResult | undefined;

  constructor(cause: unknown, delivered?: ScoringMessageResult) {
    super(cause instanceof Error ? cause.message : 'Post-delivery step failed.', { cause });
    this.name = 'PostDeliveryError';
    this.delivered = delivered;
  }
}

const TURN_WINDOW_MS = 90_000;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_MODEL_STEPS = 8;
const MAX_PENDING_TOOL_CALLS = 8;
const MAX_TOTAL_TOOL_CALLS = 16;
const EVENT_MUTATION_TOOLS = new Set(['add_event', 'edit_event', 'delete_event']);

interface ToolOutput {
  usesDefaultTarget?: boolean;
  error?: unknown;
  version?: number;
  event?: { date: string };
  deleted?: { date: string };
  previousDate?: string;
}

export interface ScoringMessageInput {
  turnId: string;
  chatId: number | string;
  text: string;
  bot: BotService;
  ai: Ai;
  send: (reply: string) => Promise<void>;
  publicUrl?: string | undefined;
  appendLinks?: boolean | undefined;
  deferMemory?: ((task: Promise<void>) => void) | undefined;
}

export interface ScoringMessageResult {
  reply: string;
  links: string[];
}

interface TurnContext {
  id: string;
  message: string;
  productHelp?: boolean;
  deadline: number;
  bot: BotService;
  ai: Ai;
  send: (reply: string) => Promise<void>;
  publicUrl?: string | undefined;
  appendLinks: boolean;
}

function parseToolOutput(raw: string | undefined): ToolOutput | null {
  try {
    return JSON.parse(raw || 'null') as ToolOutput | null;
  } catch {
    return null;
  }
}

function dayLink(date: string, publicUrl: string): string {
  return new URL(dayReviewPath(date), publicUrl).href;
}

function collectMutationLinks(
  toolName: string | undefined,
  result: ToolOutput,
  publicUrl: string,
  urls: Set<string>,
): void {
  if (toolName === 'update_rubric' && Number.isInteger(result.version)) {
    urls.add(new URL(RUBRIC_PATH, publicUrl).href);
  }
  if (toolName === 'set_point_target' && result.usesDefaultTarget === false) {
    urls.add(new URL(SETTINGS_PATH, publicUrl).href);
  }
  if (!toolName || !EVENT_MUTATION_TOOLS.has(toolName)) {
    return;
  }
  const dates = [result.event?.date, result.deleted?.date, result.previousDate];
  for (const date of dates) {
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      urls.add(dayLink(date, publicUrl));
    }
  }
}

export function changeLinks(state: ModelItem[], publicUrl = DEFAULT_PUBLIC_URL): string[] {
  const calls = new Map(
    state.filter((item) => item.type === 'function_call').map((item) => [item.call_id, item.name]),
  );
  const urls = new Set<string>();
  for (const item of state) {
    if (item.type !== 'function_call_output') {
      continue;
    }
    const result = parseToolOutput(item.output);
    if (!result || result.error) {
      continue;
    }
    collectMutationLinks(calls.get(item.call_id), result, publicUrl, urls);
  }
  return [...urls];
}

async function resolveRouting(ai: Ai, opened: OpenedTurn, message: string): Promise<Routing> {
  if (opened.turn.thread_id) {
    return {
      productHelp: opened.turn.routing?.productHelp,
      inScope: true,
      threadId: opened.turn.thread_id,
      language: opened.turn.routing?.language || opened.profile?.language || 'en',
    };
  }
  if (opened.turn.routing?.inScope !== undefined) {
    return routeSchema.parse(opened.turn.routing);
  }
  return ai.route({
    threads: opened.threads,
    recent: opened.recent,
    message,
    preferredLanguage: opened.profile?.language || 'en',
  });
}

async function refuseOutOfScope(context: TurnContext, language: string): Promise<string> {
  const refused = scopeReply(language);
  const base = { id: context.id, state: [] as unknown[], reply: refused };
  await context.bot.saveState({ ...base, memorySaved: true });
  await context.send(refused);
  await context.bot.saveState({ ...base, delivered: true, memorySaved: true });
  return refused;
}

function buildInitialState(
  existing: ModelItem[],
  history: RoutedTurn['history'],
  message: string,
): ModelItem[] {
  if (existing.length > 0) {
    return existing;
  }
  const prior = history.flatMap(({ user_text, reply }) => [
    { role: 'user', content: sliceSafe(user_text, MAX_MESSAGE_LENGTH) },
    { role: 'assistant', content: sliceSafe(reply, 2000) },
  ]);
  return compactTurnState([...prior, { role: 'user', content: message }]);
}

function appendBoundedState(state: ModelItem[], additions: ModelItem[]): void {
  const bounded = compactTurnState([...state, ...additions]);
  state.splice(0, state.length, ...bounded);
}

async function routeTurn(
  context: TurnContext,
  opened: OpenedTurn,
): Promise<{ routed: RoutedTurn; state: ModelItem[] } | { refused: string }> {
  const routing = await resolveRouting(context.ai, opened, context.message);
  context.productHelp = routing.productHelp === true;
  if (!routing.inScope && !context.productHelp) {
    const refused = await refuseOutOfScope(context, routing.language);
    return { refused };
  }
  const routed = await context.bot.routeTurn({
    id: context.id,
    threadId: opened.turn.thread_id || routing.threadId,
    language: routing.language,
    productHelp: context.productHelp,
  });
  const state = buildInitialState(opened.turn.state, routed.history, context.message);
  return { routed, state };
}

function pendingToolCalls(state: ModelItem[]): ModelItem[] {
  const completed = new Set(
    state.filter(({ type }) => type === 'function_call_output').map(({ call_id }) => call_id),
  );
  const seen = new Set<string>();
  const pending: ModelItem[] = [];
  for (const item of state) {
    if (item.type !== 'function_call' || completed.has(item.call_id)) {
      continue;
    }
    if (item.call_id) {
      if (seen.has(item.call_id)) {
        throw new BotExecutionLimitError('Duplicate pending tool call ID in turn state.');
      }
      seen.add(item.call_id);
    }
    pending.push(item);
  }
  return pending;
}

function countToolRounds(state: ModelItem[]): number {
  let rounds = 0;
  let inCallGroup = false;
  for (const item of state) {
    if (item.type === 'function_call') {
      if (!inCallGroup) {
        rounds++;
        inCallGroup = true;
      }
    } else if (item.type === 'function_call_output') {
      inCallGroup = false;
    }
  }
  return rounds;
}

function countToolCalls(state: ModelItem[]): number {
  return state.filter((item) => item.type === 'function_call').length;
}

function validateModelOutputCalls(state: ModelItem[], output: ModelItem[]): ModelItem[] {
  const incomingCalls = output.filter((item) => item.type === 'function_call');
  if (incomingCalls.length === 0) {
    return incomingCalls;
  }
  if (incomingCalls.length > MAX_PENDING_TOOL_CALLS) {
    throw new BotExecutionLimitError('Too many tool operations in one response.');
  }
  const existingCallIds = new Set<string>();
  for (const item of state) {
    if (item.type === 'function_call' && item.call_id) {
      existingCallIds.add(item.call_id);
    }
  }
  const seenIncoming = new Set<string>();
  for (const call of incomingCalls) {
    if (!call.call_id) {
      throw Error('Invalid model tool call.');
    }
    if (existingCallIds.has(call.call_id) || seenIncoming.has(call.call_id)) {
      throw Error('Model returned a duplicate tool call ID.');
    }
    seenIncoming.add(call.call_id);
  }
  return incomingCalls;
}

function parseToolArguments(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function toolErrorStatus(error: unknown): number | null {
  if (!(error instanceof Error) || !('status' in error)) {
    return null;
  }
  return typeof error.status === 'number' ? error.status : null;
}

async function runSingleTool(context: TurnContext, call: ModelItem): Promise<unknown> {
  if (!call.call_id) {
    throw Error('Invalid model tool call.');
  }
  const args = parseToolArguments(call.arguments);
  if (!call.name || !args) {
    return { error: 'Invalid tool call arguments.', status: 400 };
  }
  try {
    const parsed = parse(botToolCallSchema, {
      turnId: context.id,
      callId: call.call_id,
      name: call.name,
      args,
    });
    return await context.bot.runTool(parsed);
  } catch (error) {
    const status = toolErrorStatus(error);
    if (error instanceof Error && status !== null && status >= 400 && status < 500) {
      return { error: error.message, status };
    }
    throw error;
  }
}

async function executePendingTools(context: TurnContext, state: ModelItem[]): Promise<void> {
  const pending = pendingToolCalls(state);
  if (pending.length > MAX_PENDING_TOOL_CALLS) {
    throw new BotExecutionLimitError('Too many tool operations in one response.');
  }
  for (const call of pending) {
    // Reserve space for a compact receipt before a write. Read-only calls may
    // compact earlier output but never change the account.
    if (!isReadOnlyTool(call.name)) {
      compactTurnState([
        ...state,
        {
          type: 'function_call_output',
          call_id: call.call_id ?? '',
          output: ' '.repeat(WRITE_RECEIPT_BYTES),
        },
      ]);
    }
    const result = await runSingleTool(context, call);
    const outputItem: ModelItem = {
      type: 'function_call_output',
      ...(call.call_id ? { call_id: call.call_id } : {}),
      output: serializeToolOutput(call.name, result),
    };
    appendBoundedState(state, [outputItem]);
    await context.bot.saveState({ id: context.id, state });
  }
}

function checkpointedReply(state: ModelItem[]): string | null {
  let boundary = -1;
  for (let index = state.length - 1; index >= 0; index--) {
    const item = state[index];
    if (
      item?.role === 'user' ||
      item?.type === 'function_call' ||
      item?.type === 'function_call_output'
    ) {
      boundary = index;
      break;
    }
  }
  const trailing = state
    .slice(boundary + 1)
    .filter((item) => item.type === 'message' && item.role === 'assistant');
  if (trailing.length === 0) {
    return null;
  }
  return outputText({ output: trailing }) || null;
}

async function runModelSteps(
  context: TurnContext,
  instructions: string,
  state: ModelItem[],
): Promise<string> {
  // Persist model calls before executing them, and replay missing tool receipts after a crash.
  for (let step = 0; step < MAX_MODEL_STEPS; step++) {
    if (Date.now() > context.deadline) {
      throw Error('The request exceeded its processing window.');
    }
    await executePendingTools(context, state);
    // A completed model answer may already be checkpointed by a previous process.
    const recovered = checkpointedReply(state);
    if (recovered) {
      return recovered;
    }
    const priorRounds = countToolRounds(state);
    if (priorRounds >= MAX_MODEL_STEPS) {
      throw new BotExecutionLimitError('The assistant did not finish this request.');
    }
    if (jsonUtf8Bytes(state) > MAX_TURN_STATE_BYTES) {
      appendBoundedState(state, []);
      await context.bot.saveState({ id: context.id, state });
    }
    const result = await context.ai.respond({
      instructions,
      input: state,
      ...(context.productHelp ? {} : { tools, parallel_tool_calls: false }),
      max_output_tokens: 2000,
    });
    if (jsonUtf8Bytes(result.output) > MAX_MODEL_OUTPUT_BYTES) {
      throw Error('Model output is too large.');
    }
    const incomingCalls = validateModelOutputCalls(state, result.output);
    if (context.productHelp && incomingCalls.length) {
      throw Error('Unexpected tool call in a help reply.');
    }
    const exceedsBudget =
      priorRounds + 1 >= MAX_MODEL_STEPS ||
      countToolCalls(state) + incomingCalls.length > MAX_TOTAL_TOOL_CALLS;
    if (incomingCalls.length > 0 && exceedsBudget) {
      throw new BotExecutionLimitError('The assistant did not finish this request.');
    }
    appendBoundedState(state, result.output);
    await context.bot.saveState({ id: context.id, state });
    if (incomingCalls.length === 0) {
      return outputText(result);
    }
  }
  throw new BotExecutionLimitError('The assistant did not finish this request.');
}

function hasCommittedWrite(state: ModelItem[]) {
  const writes = new Set(
    state
      .filter((item) => item.type === 'function_call' && !isReadOnlyTool(item.name))
      .map((item) => item.call_id),
  );
  return state.some((item) => {
    if (item.type !== 'function_call_output' || !writes.has(item.call_id)) {
      return false;
    }
    const result = parseToolOutput(item.output);
    return !!result && !result.error;
  });
}

async function executeTurn(
  context: TurnContext,
  opened: OpenedTurn,
  routed: RoutedTurn,
  state: ModelItem[],
): Promise<ScoringMessageResult> {
  const instructions = systemPrompt(
    context.productHelp
      ? (opened.profile?.language ?? routed.thread.language)
      : routed.thread.language,
    opened.rubric,
    routed.thread.summary,
    opened.profile?.time_zone ?? null,
    undefined,
    { language: opened.profile?.language ?? 'en', target: opened.target },
  );
  let reply: string;
  try {
    const prompt = context.productHelp
      ? `${instructions}\nThis is a read-only product question. When asked what is new, you can mention that Telegram sign-in now includes the terms agreement and the introductory tour for an empty Telegram-only calendar, and that you can explain the current scoring guide without changing it. For limits, you can process up to ${MAX_MESSAGE_LENGTH} characters of a message. You cannot publish a public calendar or guide, schedule reminders or send announcements to other people. Answer it, without requesting a timezone, asking to adjust a target or trying to save anything. The current guide is above. When useful share its private web link ${new URL('/rubric', context.publicUrl || DEFAULT_PUBLIC_URL).href}. The link requires sign-in. Never claim to publish a guide.`
      : instructions;
    reply = await runModelSteps(context, prompt, state);
  } catch (error) {
    if (!(error instanceof BotExecutionLimitError) || !hasCommittedWrite(state)) {
      throw error;
    }
    reply = botText(opened.profile?.language ?? 'en', 'requestFailed');
  }
  if (!reply) {
    throw new Error('The assistant did not finish this request.');
  }
  const links = changeLinks(state, context.publicUrl);
  if (context.appendLinks && links.length > 0) {
    reply += `\n\n${links.join('\n')}`;
  }
  await context.bot.saveState({ id: context.id, state, reply });
  return { reply, links };
}

async function deliverReply(
  context: TurnContext,
  state: ModelItem[],
  delivered: ScoringMessageResult,
): Promise<void> {
  await context.send(delivered.reply);
  try {
    await context.bot.saveState({ id: context.id, state, reply: delivered.reply, delivered: true });
  } catch (error) {
    throw new PostDeliveryError(error, delivered);
  }
}

async function saveMemory(
  context: TurnContext,
  turn: OpenedTurn['turn'],
  state: ModelItem[],
  reply: string,
  existingRoute?: RoutedTurn,
): Promise<void> {
  let routed = existingRoute;
  if (!routed) {
    routed = await context.bot.routeTurn({
      id: context.id,
      threadId: turn.thread_id,
      language: turn.routing?.language || 'English',
    });
  }
  const summary = (await context.ai.summarize(routed.thread.summary, state, reply)).trim();
  if (summary) {
    await context.bot.saveSummary({ id: context.id, summary });
  }
  await context.bot.saveState({
    id: context.id,
    state,
    reply,
    delivered: true,
    memorySaved: true,
  });
}

async function persistTurnMemory(
  context: TurnContext,
  turn: OpenedTurn['turn'],
  state: ModelItem[],
  delivered: ScoringMessageResult,
  routed: RoutedTurn | undefined,
  deferMemory?: (task: Promise<void>) => void,
): Promise<void> {
  const persist = async (): Promise<void> => {
    await saveMemory(context, turn, state, delivered.reply, routed);
  };
  if (deferMemory) {
    deferMemory(
      Promise.resolve()
        .then(persist)
        .catch((error: unknown) => {
          console.error('Deferred bot memory persistence failed', {
            kind: error instanceof Error ? error.name : 'UnknownError',
          });
        }),
    );
    return;
  }
  try {
    await persist();
  } catch (error) {
    throw new PostDeliveryError(error, delivered);
  }
}

export async function processScoringMessage(
  input: ScoringMessageInput,
): Promise<ScoringMessageResult> {
  const context: TurnContext = {
    id: input.turnId,
    message: sliceSafe(input.text, MAX_MESSAGE_LENGTH),
    deadline: Date.now() + TURN_WINDOW_MS,
    bot: input.bot,
    ai: input.ai,
    send: input.send,
    publicUrl: input.publicUrl,
    appendLinks: input.appendLinks ?? true,
  };
  const opened = await context.bot.openTurn({
    id: context.id,
    chatId: String(input.chatId),
    text: context.message,
  });
  const turn = opened.turn;
  if (turn.delivered && turn.memory_saved) {
    return { reply: turn.reply ?? '', links: changeLinks(turn.state, context.publicUrl) };
  }
  let state = turn.state;
  let reply = turn.reply ?? '';
  let links: string[] | undefined;
  let routed: RoutedTurn | undefined;
  if (!reply) {
    const routedPhase = await routeTurn(context, opened);
    if ('refused' in routedPhase) {
      return { reply: routedPhase.refused, links: [] };
    }
    routed = routedPhase.routed;
    state = routedPhase.state;
    const executed = await executeTurn(context, opened, routed, state);
    reply = executed.reply;
    links = executed.links;
  }
  const delivered: ScoringMessageResult = {
    reply,
    links: links ?? changeLinks(state, context.publicUrl),
  };
  if (!turn.delivered) {
    await deliverReply(context, state, delivered);
  }
  if (!turn.memory_saved) {
    await persistTurnMemory(context, turn, state, delivered, routed, input.deferMemory);
  }
  return delivered;
}

import { systemPrompt } from './system-prompt.js';
import { prompts } from '#prompts';
import { supportedLanguageOrName } from '../../../shared/i18n/languages.js';
import { sliceSafe } from '../../../shared/text.js';
import type { Ai, ModelItem, OpenedTurn, RoutedTurn, Routing } from './ai-types.js';
import { confirmedChanges, routeSchema } from './ai-types.js';
import { botText, scopeReply } from './language.js';
import type { BotService } from './service.js';
import {
  BotExecutionLimitError,
  compactTurnState,
  isReadOnlyTool,
  jsonUtf8Bytes,
  MAX_MODEL_OUTPUT_BYTES,
  MAX_TURN_STATE_BYTES,
  parseJsonObject,
  serializeToolOutput,
  WRITE_RECEIPT_BYTES,
} from './state-budget.js';
import { telegramTools } from './tool-definitions.js';
import { actionCount, runTool } from './tool-execution.js';
import { telegramErrorCode } from './telegram-client.js';
import {
  checkpointDelivery,
  replyProgress,
  type ReplyProgress,
} from '../messaging/reply-progress.js';
import { plainTelegramReply } from './telegram-reply.js';
import { recapContract, unpackRecap } from './statistics-reply.js';
import { statisticsForReply, type Statistics } from './statistics-card.js';
import {
  changeLinks,
  claimsMatchReceipts,
  receiptLinks,
  writes,
  type Receipts,
} from './write-receipts.js';
import {
  createXai,
  DEFAULT_XAI_MODEL,
  DEFAULT_XAI_ROUTER_MODEL,
  outputText,
  tools,
} from './xai.js';

export {
  changeLinks,
  BotExecutionLimitError,
  createXai,
  DEFAULT_XAI_MODEL,
  DEFAULT_XAI_ROUTER_MODEL,
  tools,
};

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
export interface ChartDelivery {
  data: Statistics;
  reflection: string;
}
type SendReply = (
  reply: string,
  links: string[],
  language: string,
  chart?: ChartDelivery,
  progress?: ReplyProgress,
) => Promise<void>;
interface TelegramDelivery {
  delivered?: () => void;
  channel?: 'whatsapp' | 'telegram' | 'discord';
  preferAccountLanguage?: boolean;
  start: () => void;
  progress: SendReply;
}

export interface ScoringMessageInput {
  turnId: string;
  chatId: number | string;
  text: string;
  bot: BotService;
  ai: Ai;
  send: SendReply;
  publicUrl?: string | undefined;
  telegram?: TelegramDelivery;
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
  calendarLookup?: boolean;
  deadline: number;
  bot: BotService;
  ai: Ai;
  send: SendReply;
  publicUrl?: string | undefined;
  telegram: TelegramDelivery | undefined;
  language: string;
}

async function resolveRouting(context: TurnContext, opened: OpenedTurn): Promise<Routing> {
  if (opened.turn.thread_id) {
    return {
      productHelp: opened.turn.routing?.productHelp,
      calendarLookup: opened.turn.routing?.calendarLookup,
      inScope: true,
      threadId: opened.turn.thread_id,
      language: opened.turn.routing?.language || opened.profile?.language || 'en',
    };
  }
  if (opened.turn.routing?.inScope !== undefined) {
    return routeSchema.parse(opened.turn.routing);
  }
  const route = await context.ai.route({
    threads: opened.threads,
    recent: opened.recent,
    message: context.message,
    preferredLanguage: opened.profile?.language || 'en',
  });
  // A transcript reflects the speaker's language. With an explicit voice
  // preference, keep the reply and chart in the account language by default.
  return context.telegram?.preferAccountLanguage && opened.profile?.language
    ? { ...route, language: opened.profile.language }
    : route;
}

async function refuseOutOfScope(context: TurnContext, language: string): Promise<string> {
  const refused = scopeReply(language);
  const base = { id: context.id, state: [] as unknown[], reply: refused };
  await context.bot.saveState({ ...base, memorySaved: true });
  await context.send(refused, [], language);
  context.telegram?.delivered?.();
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
  const routing = await resolveRouting(context, opened);
  if (!routing.inScope) {
    const refused = await refuseOutOfScope(context, routing.language);
    return { refused };
  }
  context.productHelp = routing.productHelp === true;
  context.calendarLookup = Boolean(
    context.telegram && !context.productHelp && opened.profile?.time_zone && routing.calendarLookup,
  );
  const routed = await context.bot.routeTurn({
    id: context.id,
    threadId: opened.turn.thread_id || routing.threadId,
    language: routing.language,
    productHelp: context.productHelp,
    calendarLookup: context.calendarLookup,
  });
  context.language =
    supportedLanguageOrName(routed.thread.language) ?? opened.profile?.language ?? 'en';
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
  return state.reduce(
    (sum, item) => sum + (item.type === 'function_call' ? actionCount(item) : 0),
    0,
  );
}

function validateModelOutputCalls(state: ModelItem[], output: ModelItem[]): ModelItem[] {
  if (output.some((item) => item.type === 'function_call_output')) {
    throw Error('A model response cannot supply tool receipts.');
  }
  const incomingCalls = output.filter((item) => item.type === 'function_call');
  if (incomingCalls.length === 0) {
    return incomingCalls;
  }
  if (countToolCalls(incomingCalls) > MAX_PENDING_TOOL_CALLS) {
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

async function executePendingTools(context: TurnContext, state: ModelItem[]): Promise<void> {
  const pending = pendingToolCalls(state);
  if (
    countToolCalls(pending) > MAX_PENDING_TOOL_CALLS ||
    countToolCalls(state) > MAX_TOTAL_TOOL_CALLS
  ) {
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
          output: ' '.repeat(WRITE_RECEIPT_BYTES * actionCount(call)),
        },
      ]);
    }
    const result = await runTool(context.bot, context.id, call, Boolean(context.telegram));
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

function takeConfirmation(calls: ModelItem[], pending: Receipts) {
  let confirmation = '';
  for (const call of calls) {
    const args = parseJsonObject(call.arguments);
    if (!args || !('confirmation' in args || 'confirmedChanges' in args)) {
      continue;
    }
    const { confirmation: text, confirmedChanges: claims, ...rest } = args;
    call.arguments = JSON.stringify(rest);
    const parsed = confirmedChanges.safeParse(claims);
    if (
      typeof text === 'string' &&
      text.length <= 700 &&
      parsed.data?.length &&
      claimsMatchReceipts(pending, parsed.data)
    ) {
      confirmation ||= text.trim();
    }
  }
  return confirmation;
}

async function notifyProgress(context: TurnContext, state: ModelItem[], text: string) {
  const plain = plainTelegramReply(text);
  if (!context.telegram || !plain) {
    return;
  }
  const write = writes(state).at(-1);
  if (!write?.item.output) {
    return;
  }
  const last = write.item;
  const updated = JSON.stringify({ ...parseJsonObject(last.output), telegramConfirmation: plain });
  if (
    jsonUtf8Bytes(state) + jsonUtf8Bytes(updated) - jsonUtf8Bytes(write.item.output) >
    MAX_TURN_STATE_BYTES
  ) {
    return;
  }
  try {
    await context.telegram.progress(
      text,
      receiptLinks(write.saved, context.publicUrl),
      context.language,
    );
  } catch (error) {
    if (telegramErrorCode(error) === 403) {
      throw error;
    }
    // Leave this change unconfirmed for the final reply.
    return;
  }
  last.output = updated;
  await checkpointDelivery(() => context.bot.saveState({ id: context.id, state }));
}

function draftCorrection(context: TurnContext, state: ModelItem[], claims?: string[]) {
  if (claims?.length && !claimsMatchReceipts(writes(state), claims)) {
    return prompts.missingReceipt();
  }
  // The router identifies a clear lookup but never selects dates or tools.
  // Allow the assistant to explain errors after a failed lookup.
  const lookedUp = state.some(
    (item) =>
      item.type === 'function_call' &&
      (item.name === 'find_events' || item.name === 'period_stats'),
  );
  if (context.calendarLookup && !lookedUp) {
    return prompts.missingLookup();
  }
  return '';
}

async function requestStep(
  context: TurnContext,
  state: ModelItem[],
  instructions: string,
  correction: string,
) {
  const available = context.telegram ? telegramTools : tools;
  const statistics = context.telegram && statisticsForReply(state);
  const recap = statistics && recapContract(statistics.period);
  // A statistics read is not a terminal action. The assistant may still
  // need to complete another explicit request before composing the recap.
  const response = await context.ai.respond(
    {
      instructions: (recap ? `${instructions}\n${prompts.recap()}` : instructions) + correction,
      input: state,
      ...(recap ? { text: { format: recap.format } } : {}),
      ...(context.productHelp ? {} : { tools: available, parallel_tool_calls: false }),
      max_output_tokens: 2000,
    },
    context.telegram && !recap ? 'messenger' : undefined,
  );
  return { response, statistics };
}

function checkStepBudget(priorRounds: number, state: ModelItem[], incomingCalls: ModelItem[]) {
  const exceedsBudget =
    priorRounds + 1 >= MAX_MODEL_STEPS ||
    countToolCalls(state) + countToolCalls(incomingCalls) > MAX_TOTAL_TOOL_CALLS;
  if (incomingCalls.length > 0 && exceedsBudget) {
    throw new BotExecutionLimitError('The assistant did not finish this request.');
  }
}

async function checkpointStep(
  context: TurnContext,
  state: ModelItem[],
  step: Awaited<ReturnType<typeof requestStep>>,
  incomingCalls: ModelItem[],
) {
  const { response, statistics } = step;
  const pending = context.telegram ? writes(state).filter((write) => !write.confirmation) : [];
  // A progress update may cover only the preceding receipt. Strip its
  // metadata even if we drop the text, so the next tool can still run.
  const preceding = pending.filter((write) => write.item === state.at(-1));
  const confirmation = context.telegram ? takeConfirmation(incomingCalls, preceding) : '';
  const result =
    statistics && !incomingCalls.length
      ? unpackRecap(response, statistics, context.language, pending)
      : response;
  appendBoundedState(state, result.output);
  await context.bot.saveState({ id: context.id, state });
  return { result, confirmation };
}

async function runModelSteps(
  context: TurnContext,
  instructions: string,
  state: ModelItem[],
): Promise<string> {
  let correction = '';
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
    const draft = await requestStep(context, state, instructions, correction);
    const { response } = draft;
    if (jsonUtf8Bytes(response.output) > MAX_MODEL_OUTPUT_BYTES) {
      throw Error('Model output is too large.');
    }
    const incomingCalls = validateModelOutputCalls(state, response.output);
    if (context.productHelp && incomingCalls.length) {
      throw Error('Unexpected tool call in a final reply.');
    }
    const issue = incomingCalls.length
      ? ''
      : draftCorrection(context, state, response.claimedChanges);
    if (issue) {
      // Discard the draft before checkpointing. Retain all tool receipts.
      if (correction) {
        return botText(context.language, 'requestFailed');
      }
      correction = issue;
      continue;
    }
    checkStepBudget(priorRounds, state, incomingCalls);
    const { result, confirmation } = await checkpointStep(context, state, draft, incomingCalls);
    if (incomingCalls.length === 0) {
      return outputText(result);
    }
    // Only fresh responses emit progress. A retry resumes the checkpointed
    // calls without re-sending a message or treating it as the final reply.
    if (confirmation) {
      await notifyProgress(context, state, confirmation);
    }
  }
  throw new BotExecutionLimitError('The assistant did not finish this request.');
}

async function executeTurn(
  context: TurnContext,
  opened: OpenedTurn,
  routed: RoutedTurn,
  state: ModelItem[],
): Promise<ScoringMessageResult> {
  const instructions = systemPrompt(
    context.productHelp ? (opened.profile?.language ?? context.language) : routed.thread.language,
    opened.rubric,
    routed.thread.summary,
    opened.profile?.time_zone ?? null,
    undefined,
    {
      language: opened.profile?.language ?? 'en',
      calendarFormat: opened.profile?.calendar_format,
      target: opened.target,
      telegram: Boolean(context.telegram),
      whatsapp: context.telegram?.channel === 'whatsapp',
      discord: context.telegram?.channel === 'discord',
      continuingThread: routed.history.length > 0,
      productHelp: context.productHelp === true,
    },
  );
  let reply: string;
  try {
    reply = await runModelSteps(context, instructions, state);
  } catch (error) {
    if (!(error instanceof BotExecutionLimitError) || !writes(state).length) {
      throw error;
    }
    reply = botText(opened.profile?.language ?? 'en', 'requestFailed');
  }
  if (!reply) {
    throw new Error('The assistant did not finish this request.');
  }
  const links = changeLinks(state, context.publicUrl);
  await context.bot.saveState({ id: context.id, state, reply });
  return { reply, links };
}

async function deliverReply(
  context: TurnContext,
  state: ModelItem[],
  delivered: ScoringMessageResult,
): Promise<void> {
  const links = context.telegram ? changeLinks(state, context.publicUrl, true) : delivered.links;
  const statistics =
    context.telegram && typeof state.at(-1)?.telegramReflection === 'string'
      ? statisticsForReply(state)
      : undefined;
  const note = state.at(-1)?.telegramReflection;
  const reflection =
    typeof note === 'string' && statistics && statistics.eventCount > 0 ? note : '';
  const chart = statistics ? { data: statistics, reflection } : undefined;
  const progress = context.telegram
    ? replyProgress(state, () =>
        context.bot.saveState({ id: context.id, state, reply: delivered.reply }),
      )
    : undefined;
  await context.send(delivered.reply, links, context.language, chart, progress);
  if (reflection) {
    delivered.reply += `\n\n${reflection}`;
  }
  if (context.telegram) {
    context.telegram.delivered?.();
    delivered.reply = [
      ...writes(state).map((write) => write.confirmation),
      plainTelegramReply(delivered.reply),
    ]
      .filter(Boolean)
      .join('\n');
  }
  try {
    const save = () =>
      context.bot.saveState({ id: context.id, state, reply: delivered.reply, delivered: true });
    if (context.telegram) {
      // The final chunk and delivered flag share a single checkpoint.
      await checkpointDelivery(save);
    } else {
      await save();
    }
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
    telegram: input.telegram,
    language: 'en',
  };
  const opened = await context.bot.openTurn({
    id: context.id,
    chatId: String(input.chatId),
    text: context.message,
  });
  const turn = opened.turn;
  context.language =
    supportedLanguageOrName(turn.routing?.language) ?? opened.profile?.language ?? 'en';
  if (turn.delivered) {
    context.telegram?.delivered?.();
  } else {
    context.telegram?.start();
  }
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

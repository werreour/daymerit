import { modelItem } from '../../integrations/xai/responses.js';
import { z } from 'zod';
import { fail } from '../../../shared/errors.js';
import type { TurnRow, User } from '../../core/types.js';
import { partialRouteSchema, type OpenedTurn, type RoutedTurn } from './ai-types.js';
import type { BotStore } from '../../models/bot.js';
import type {
  BotRoutePayload,
  BotStatePayload,
  BotSummaryPayload,
  BotTurnPayload,
} from './tool-definitions.js';

function formatTurn(turn: TurnRow): OpenedTurn['turn'] {
  return {
    ...turn,
    state: z.array(modelItem).parse(JSON.parse(turn.state) as unknown),
    routing: turn.routing ? partialRouteSchema.parse(JSON.parse(turn.routing) as unknown) : null,
  };
}

export async function openBotTurn(
  store: BotStore,
  { language, time_zone, calendar_format }: User,
  payload: BotTurnPayload,
): Promise<OpenedTurn> {
  const turn = await store.createOrReadTurn(payload.id, payload.chatId, payload.text);
  const latest = await store.readLatestRecentThread(payload.chatId);
  const threads = latest ? [latest] : [];
  const recent = latest ? await store.readRecentReplies(latest.id, payload.id, 4) : [];
  const rubric = await store.readGuide();
  const target = await store.readTarget();
  return {
    turn: formatTurn(turn),
    threads,
    profile: { language, time_zone, ...(calendar_format ? { calendar_format } : {}) },
    recent,
    rubric,
    target,
  };
}

export async function routeBotTurn(store: BotStore, payload: BotRoutePayload): Promise<RoutedTurn> {
  const turn = await store.readTurn(payload.id);
  if (!turn) {
    fail('Message not found.', 404);
  }
  if (!turn.thread_id) {
    await store.bindTurnToThread(
      turn,
      payload.threadId,
      payload.language,
      payload.productHelp,
      payload.calendarLookup,
    );
  }
  const thread = await store.readRoutedThread(turn.id);
  if (!thread) {
    fail('Thread not found.', 404);
  }
  const history = await store.readRecentReplies(thread.id, turn.id, 8);
  return { thread, history };
}

export async function saveBotSummary(store: BotStore, payload: BotSummaryPayload): Promise<void> {
  const turn = await store.readTurn(payload.id);
  if (!turn?.thread_id) {
    fail('Thread not found.', 404);
  }
  await store.updateThreadSummary(turn.thread_id, payload.summary);
}

export async function saveBotState(store: BotStore, payload: BotStatePayload): Promise<void> {
  const updated = await store.updateTurnState(payload);
  if (!updated) {
    fail('Message not found.', 404);
  }
}

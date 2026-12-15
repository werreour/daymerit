import { parse } from '../../../shared/schemas.js';
import { hash } from '../../core/crypto.js';
import type { ModelItem } from './ai-types.js';
import type { BotService } from './service.js';
import { parseJsonObject } from './state-budget.js';
import { botToolCallSchema, eventBatch, type BotToolCall } from './tool-definitions.js';

export function actionCount(call: ModelItem): number {
  if (call.name === 'batch_events') {
    const actions = parseJsonObject(call.arguments)?.actions;
    if (Array.isArray(actions)) {
      return Math.max(1, actions.length);
    }
  }
  return 1;
}

function toolFailure(error: unknown) {
  if (
    error instanceof Error &&
    'status' in error &&
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500
  ) {
    return { error: error.message, status: error.status };
  }
  throw error;
}

async function execute(bot: BotService, call: BotToolCall) {
  try {
    return await bot.runTool(call);
  } catch (error) {
    return toolFailure(error);
  }
}

export async function runTool(
  bot: BotService,
  turnId: string,
  call: ModelItem,
  telegram: boolean,
): Promise<unknown> {
  const callId = call.call_id;
  if (!callId) {
    throw Error('Invalid model tool call.');
  }
  const args = parseJsonObject(call.arguments);
  if (
    !call.name ||
    !args ||
    callId.startsWith('batch:') ||
    (!telegram && call.name === 'period_stats')
  ) {
    return { error: 'Invalid tool call arguments.', status: 400 };
  }
  try {
    if (telegram && call.name === 'batch_events') {
      const { actions } = parse(eventBatch, args);
      const results = [];
      // Replay the same ordered child IDs after an interrupted batch. Each
      // account-bound runTool rechecks the lease and its own write receipt.
      const prefix = await hash(callId);
      for (const [index, action] of actions.entries()) {
        const result = await execute(bot, {
          ...action,
          turnId,
          callId: `batch:${prefix}:${index}`,
        });
        results.push({ name: action.name, result });
      }
      return { results };
    }
    const parsed = parse(botToolCallSchema, { turnId, callId, name: call.name, args });
    return await bot.runTool(parsed);
  } catch (error) {
    return toolFailure(error);
  }
}

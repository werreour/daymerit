import type { User } from '../../core/types.js';
import type { BotStore } from '../../models/bot.js';
import type { OpenedTurn, RoutedTurn } from './ai-types.js';
import { openBotTurn, routeBotTurn, saveBotState, saveBotSummary } from './handlers.js';
import type {
  BotRoutePayload,
  BotStatePayload,
  BotSummaryPayload,
  BotToolCall,
  BotTurnPayload,
} from './tool-definitions.js';
import { executeBotTool } from './tools.js';

export interface BotService {
  openTurn(payload: BotTurnPayload): Promise<OpenedTurn>;
  routeTurn(payload: BotRoutePayload): Promise<RoutedTurn>;
  saveSummary(payload: BotSummaryPayload): Promise<void>;
  saveState(payload: BotStatePayload): Promise<void>;
  runTool(call: BotToolCall): Promise<unknown>;
}

export function createDirectBotService(
  store: BotStore,
  profile: User,
  beforeCall: () => Promise<void> = async () => {},
): BotService {
  return {
    async openTurn(payload) {
      await beforeCall();
      return openBotTurn(store, profile, payload);
    },
    async routeTurn(payload) {
      await beforeCall();
      return routeBotTurn(store, payload);
    },
    async saveSummary(payload) {
      await beforeCall();
      await saveBotSummary(store, payload);
    },
    async saveState(payload) {
      await beforeCall();
      await saveBotState(store, payload);
    },
    async runTool(call) {
      await beforeCall();
      return executeBotTool(store, call);
    },
  };
}

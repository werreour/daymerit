import { typingIndicator } from '../messaging/typing.js';
import { createTelegramApi } from './telegram-client.js';

// Telegram clears the action on every message and after at most five seconds.
const REFRESH_MS = 3500;

export function telegramTyping(token: string, chatId: number, fetcher: typeof fetch = fetch) {
  const api = createTelegramApi(token, {
    timeoutSeconds: 3,
    fetcher(input, init) {
      const stop = indicator.signal;
      const signal = init?.signal ? AbortSignal.any([stop, init.signal]) : stop;
      return fetcher(input, { ...init, signal });
    },
  });
  const indicator = typingIndicator(REFRESH_MS, () => api.sendChatAction(chatId, 'typing'));
  return indicator;
}

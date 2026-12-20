import { withDeadline } from '../http.js';
import { typingIndicator } from '../typing.js';
import { createTelegramApi } from './api.js';

// Telegram clears the action on every message and after at most five seconds.
const REFRESH_MS = 3500;

export function typing(token: string, chatId: number, fetcher: typeof fetch = fetch) {
  const indicator = typingIndicator(REFRESH_MS, () => api.sendChatAction(chatId, 'typing'));
  const api = createTelegramApi(token, {
    timeoutSeconds: 3,
    fetcher: withDeadline(fetcher, indicator.signal),
  });
  return indicator;
}

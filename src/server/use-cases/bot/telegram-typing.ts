import { createTelegramApi } from './telegram-client.js';

// Telegram clears the action on every message and after at most five seconds.
const REFRESH_MS = 3500;

export function telegramTyping(token: string, chatId: number, fetcher: typeof fetch = fetch) {
  const request = new AbortController();
  const api = createTelegramApi(token, {
    timeoutSeconds: 3,
    fetcher(input, init) {
      const signal = init?.signal ? AbortSignal.any([request.signal, init.signal]) : request.signal;
      return fetcher(input, { ...init, signal });
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    request.abort();
  }

  function refresh() {
    if (request.signal.aborted) {
      return;
    }
    clearTimeout(timer);
    // A slow or failed chat action must never hold up the actual reply.
    void api.sendChatAction(chatId, 'typing').catch(() => undefined);
    timer = setTimeout(refresh, REFRESH_MS);
  }

  function start() {
    if (timer === undefined) {
      refresh();
    }
  }

  return { start, refresh, stop };
}

import type { Ai, Backend } from './ai-types.js';
import { createXai, processScoringMessage } from './scoring-agent.js';
import { handleTelegramUpdate } from './telegram-auth.js';
import { telegramResult } from './schemas.js';
import type { TelegramUpdate } from '../types.js';

export function createTelegramRuntime({
  token,
  allowedIds: _allowedIds,
  api,
  ai = createXai({ key: '' }),
  fetcher = fetch,
  publicUrl,
}: {
  token: string;
  allowedIds: string[] | null;
  api: Backend;
  ai?: Ai;
  fetcher?: typeof fetch;
  publicUrl?: string;
}) {
  async function telegram(method: string, data: Record<string, unknown> = {}) {
    const response = await fetcher('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(35000),
    });
    const result = telegramResult.parse(await response.json());
    if (!result.ok)
      throw Object.assign(new Error('Telegram ' + method + ' failed (' + result.error_code + ')'), {
        telegramCode: result.error_code,
      });
    return result.result;
  }
  async function handle(update: TelegramUpdate) {
    const message = update.message;
    const sender = update.callback_query?.from || message?.from;
    const chat = update.callback_query?.message?.chat || message?.chat;
    if (!sender || chat?.type !== 'private' || !/^[1-9]\d{0,19}$/.test(String(sender.id))) return;
    // Bind identity outside the model/tool layer. Even an accidental future
    // spread of model arguments cannot override the verified Telegram sender.
    const scopedApi: Backend = (path, data) => api(path, { ...data, userId: String(sender.id) });
    const authBackend = (challenge: string, action: string, data: Record<string, unknown>) =>
      scopedApi('/api/auth/bot/' + challenge + '/' + action, data);
    // Authentication must not register an identity before the user approves it,
    // especially when linking Telegram to an existing populated email account.
    if (update.callback_query || /^\/start(?:@\w+)?\s+auth_/.test(message?.text || ''))
      return handleTelegramUpdate(update, { telegram, backend: authBackend, allowedIds: null });
    await scopedApi('/api/bot/profile', {
      userId: String(sender.id),
      language: sender.language_code || 'en',
    });
    if (message?.text?.startsWith('/start'))
      return handleTelegramUpdate(update, { telegram, backend: authBackend, allowedIds: null });
    if (!message?.text) return;
    // Typing indicators are best effort and must never prevent processing.
    try {
      await telegram('sendChatAction', { chat_id: message.chat.id, action: 'typing' });
    } catch {
      /* Typing indicators must not prevent processing. */
    }
    await processScoringMessage({
      update,
      userId: String(sender.id),
      chatId: message.chat.id,
      text: message.text,
      api: scopedApi,
      ai,
      ...(publicUrl ? { publicUrl } : {}),
      send: async (text) => {
        for (let start = 0; start < text.length; start += 3800) {
          await telegram('sendMessage', {
            chat_id: message.chat.id,
            text: text.slice(start, start + 3800),
          });
        }
      },
    });
  }
  return { handle, telegram };
}

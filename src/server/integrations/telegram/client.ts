import type { MessageEntity } from 'grammy/types';
import { InlineKeyboard, InputFile, type Api, type Context } from 'grammy/web';
import type { MessengerClient } from '../messenger.js';
import { createTelegramApi, telegramErrorCode } from './api.js';
import { downloadAudio, type TelegramAudio } from './media.js';
import { typing } from './typing.js';

export interface TelegramClient extends MessengerClient<TelegramAudio> {
  text(body: string, entities?: MessageEntity[], silent?: boolean): Promise<void>;
  photo(png: Uint8Array, caption: string, entities?: MessageEntity[]): Promise<boolean>;
}

type Buttons = { title: string; id: string }[];

function keyboard(buttons: Buttons) {
  const markup = new InlineKeyboard();
  for (const button of buttons) {
    markup.text(button.title, button.id);
  }
  return markup;
}

export function createTelegramClient(
  api: Api,
  chatId: number,
  token: string,
  fetcher: typeof fetch = fetch,
): TelegramClient {
  return {
    downloadAudio: (audio) => downloadAudio(token, audio, fetcher),
    typing: () => typing(token, chatId, fetcher),
    async text(body, entities = [], silent = false) {
      await api.sendMessage(chatId, body, {
        entities,
        link_preview_options: { is_disabled: true },
        disable_notification: silent,
      });
    },
    async buttons(body, buttons) {
      await api.sendMessage(chatId, body, {
        reply_markup: keyboard(buttons),
        link_preview_options: { is_disabled: true },
      });
    },
    async photo(png, caption, entities = []) {
      try {
        await api.sendPhoto(chatId, new InputFile(png, 'daymerit.png'), {
          caption,
          caption_entities: entities,
        });
        return true;
      } catch (error) {
        if (telegramErrorCode(error) !== 400) {
          throw error;
        }
        return false;
      }
    },
  };
}

export async function sendNotice(
  token: string,
  chatId: number,
  text: string,
  fetcher: typeof fetch,
) {
  const api = createTelegramApi(token, { timeoutSeconds: 5, fetcher });
  await api.sendMessage(chatId, text);
}

export async function reply(ctx: Context, text: string, buttons?: Buttons) {
  await ctx.reply(text, buttons ? { reply_markup: keyboard(buttons) } : {});
}

// Both callback operations are best-effort once the decision has been handled.
export async function acknowledgeCallback(ctx: Context, text?: string) {
  await ctx.answerCallbackQuery(text ? { text, show_alert: true } : {}).catch(() => undefined);
}

export async function clearReplyKeyboard(ctx: Context) {
  const message = ctx.callbackQuery?.message;
  if (message && message.message_id > 0) {
    await ctx.api
      .editMessageReplyMarkup(message.chat.id, message.message_id, {
        reply_markup: new InlineKeyboard([]),
      })
      .catch(() => undefined);
  }
}

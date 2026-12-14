import { DEFAULT_PUBLIC_URL } from '../../../shared/config.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { statsCommand } from '../stats.js';
import { Bot, InlineKeyboard, type Api, type Context } from 'grammy/web';
import type { BotFullInfo } from 'grammy/types';
import { chunkText } from '../../../shared/text.js';
import type { Ai } from './ai-types.js';
import { botText } from './language.js';
import {
  TELEGRAM_USER_ID,
  toActionableTelegramUpdate,
  type TelegramUpdateInput,
} from './schemas.js';
import { createXai, processScoringMessage } from './scoring-agent.js';
import type { BotService } from './service.js';
import { createTelegramAuthComposer, type TelegramAuthService } from './telegram-auth.js';
import { createBotInfo, createTelegramClientOptions, unwrapBotError } from './telegram-client.js';

const TELEGRAM_API_TIMEOUT_SECONDS = 35;
const TELEGRAM_CHUNK_SIZE = 3800;

export interface TelegramBotServices {
  registration?: {
    controlOnly: boolean;
    required: (sender: string) => Promise<boolean>;
    accept: (sender: string, language: string) => Promise<void>;
  };
  stats?: (sender: string, command: string) => Promise<string | null>;
  auth: TelegramAuthService;
  account: (senderId: string, language: string) => Promise<BotService>;
}

export interface TelegramRuntimeOptions {
  token: string;
  allowedIds: string[] | null;
  services: TelegramBotServices;
  ai?: Ai;
  fetcher?: typeof fetch;
  publicUrl?: string;
  botUsername?: string;
  botInfo?: BotFullInfo;
}

function isAllowedPrivateUpdate(ctx: Context, allowedIds: string[] | null): boolean {
  if (ctx.callbackQuery && ctx.message) {
    return false;
  }
  const sender = ctx.callbackQuery ? ctx.callbackQuery.from : ctx.message?.from;
  const chat = ctx.callbackQuery ? ctx.callbackQuery.message?.chat : ctx.message?.chat;
  if (!sender || !chat || sender.is_bot || chat.type !== 'private' || chat.id !== sender.id) {
    return false;
  }
  const senderId = String(sender.id);
  return TELEGRAM_USER_ID.test(senderId) && (!allowedIds || allowedIds.includes(senderId));
}

async function sendChunkedMessage(api: Api, chatId: number, text: string): Promise<void> {
  for (const chunk of chunkText(text, TELEGRAM_CHUNK_SIZE)) {
    await api.sendMessage(chatId, chunk, { link_preview_options: { is_disabled: true } });
  }
}

async function sendTypingIndicator(ctx: Context): Promise<void> {
  // Typing indicators are best effort and must never prevent processing.
  try {
    await ctx.replyWithChatAction('typing');
  } catch {
    /* Typing indicators must not prevent processing. */
  }
}

async function agreementButton(token: string, sender: string, expires: number) {
  const digest = await hash(`daymerit-terms:${sender}:${expires}:${token}`);
  return `terms:${expires}:${digest.slice(0, 32)}`;
}

async function requestAgreement(
  ctx: Context,
  options: TelegramRuntimeOptions,
  sender: string,
  language: string,
) {
  const site = options.publicUrl || DEFAULT_PUBLIC_URL;
  const links = ['/terms', '/privacy'].map((path) => new URL(path, site).href);
  const data = await agreementButton(options.token, sender, timestamp() + 600);
  await ctx.reply([botText(language, 'agreement'), ...links].join('\n\n'), {
    reply_markup: new InlineKeyboard().text(botText(language, 'acceptTerms'), data),
    link_preview_options: { is_disabled: true },
  });
}

export function createTelegramRuntime(options: TelegramRuntimeOptions) {
  const ai = options.ai ?? createXai({ key: '' });
  const { services } = options;
  const client = createTelegramClientOptions({
    timeoutSeconds: TELEGRAM_API_TIMEOUT_SECONDS,
    ...(options.fetcher ? { fetcher: options.fetcher } : {}),
  });
  const bot = new Bot(options.token, {
    botInfo: options.botInfo ?? createBotInfo(options.token, options.botUsername),
    client,
  });

  const privateBot = bot.filter((ctx) => isAllowedPrivateUpdate(ctx, options.allowedIds));
  // Authentication must run before account resolution so sign-in or linking never registers an account before consent.
  privateBot.use(createTelegramAuthComposer(services.auth));
  privateBot.callbackQuery(/^terms:(\d{10}):[a-f0-9]{32}$/, async (ctx) => {
    const registration = services.registration;
    const sender = String(ctx.from.id);
    const language = ctx.from.language_code ?? 'en';
    const expires = Number(ctx.match[1]);
    const expected = await agreementButton(options.token, sender, expires);
    await ctx.answerCallbackQuery().catch(() => undefined);
    if (!registration || !sameSecret(ctx.callbackQuery.data, expected)) {
      return;
    }
    if (expires <= timestamp()) {
      await requestAgreement(ctx, options, sender, language);
      return;
    }
    await registration.accept(sender, language);
    await ctx.editMessageReplyMarkup({ reply_markup: new InlineKeyboard() }).catch(() => undefined);
    await ctx.reply(botText(language, 'activityHelp'));
  });
  privateBot.on('message:text', async (ctx) => {
    const sender = ctx.from;
    const senderId = String(sender.id);
    const language = sender.language_code ?? 'en';
    const needsAgreement =
      !statsCommand.test(ctx.message.text) && (await services.registration?.required(senderId));
    if (needsAgreement) {
      await requestAgreement(ctx, options, senderId, language);
      return;
    }
    if (/^\/start(?:@\w+)?(?:\s|$)/.test(ctx.message.text)) {
      await ctx.reply(botText(language, 'activityHelp'));
      return;
    }
    if (statsCommand.test(ctx.message.text)) {
      const message = await services.stats?.(senderId, ctx.message.text);
      if (message) {
        await ctx.reply(message, {
          link_preview_options: { is_disabled: true },
          protect_content: true,
        });
      }
      return;
    }
    // A first message can race acceptance or be redelivered after a failed prompt.
    // Once admitted as a control, never replay its text as a scoring request.
    if (services.registration?.controlOnly) {
      await ctx.reply(botText(language, 'activityHelp'));
      return;
    }
    // Resolve and bind the authenticated account once outside the model/tool layer.
    const accountService = await services.account(senderId, language);
    await sendTypingIndicator(ctx);
    await processScoringMessage({
      turnId: `telegram-${ctx.update.update_id}`,
      chatId: ctx.chat.id,
      text: ctx.message.text,
      bot: accountService,
      ai,
      ...(options.publicUrl ? { publicUrl: options.publicUrl } : {}),
      send: (text) => sendChunkedMessage(ctx.api, ctx.chat.id, text),
    });
  });

  async function handle(input: TelegramUpdateInput): Promise<void> {
    const actionable = toActionableTelegramUpdate(input);
    if (!actionable) {
      return;
    }
    try {
      await bot.handleUpdate(actionable.update);
    } catch (error) {
      throw unwrapBotError(error);
    }
  }

  return { handle, api: bot.api };
}

import { DEFAULT_PUBLIC_URL } from '../../../shared/config.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { statsCommand } from '../stats.js';
import type { Statistics } from './statistics-card.js';
import { statisticsPng } from './statistics-renderer.js';
import { Bot, InputFile, InlineKeyboard, type Api, type Context, type Filter } from 'grammy/web';
import type { BotFullInfo } from 'grammy/types';
import { telegramReply } from './telegram-reply.js';
import { telegramTyping } from './telegram-typing.js';
import type { Ai } from './ai-types.js';
import type { TelegramRequest } from './introduction.js';
import type { TelegramAudio } from './transcription.js';
import { botText } from './language.js';
import {
  TELEGRAM_USER_ID,
  toActionableTelegramUpdate,
  type TelegramUpdateInput,
} from './schemas.js';
import { createXai, processScoringMessage, type ChartDelivery } from './scoring-agent.js';
import type { BotService } from './service.js';
import { linkCopy } from '../../../shared/i18n/bot-links.js';
import { createTelegramAuthComposer, type TelegramAuthService } from './telegram-auth.js';
import {
  createBotInfo,
  createTelegramClientOptions,
  telegramErrorCode,
  unwrapBotError,
} from './telegram-client.js';

const TELEGRAM_API_TIMEOUT_SECONDS = 35;

export interface TelegramBotServices {
  registration?: {
    controlOnly: boolean;
    required: (sender: string) => Promise<boolean>;
    accept: (sender: string, language: string) => Promise<void>;
  };
  stats?: (sender: string, command: string) => Promise<string | null>;
  auth: TelegramAuthService;
  account: (
    senderId: string,
    language: string,
  ) => Promise<
    BotService & {
      voiceLanguageSet?: boolean;
      transcribe?: (audio: TelegramAudio) => Promise<string | null>;
      prepareTelegram?: (request: TelegramRequest) => Promise<string | null>;
    }
  >;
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

async function sendStatistics(
  api: Api,
  chatId: number,
  statistics: Statistics,
  language: string,
  caption: ReturnType<typeof telegramReply>[number],
) {
  const png = statisticsPng(statistics, language);
  if (!png) {
    return false;
  }
  try {
    await api.sendPhoto(chatId, new InputFile(png, 'daymerit.png'), {
      caption: caption.text,
      caption_entities: caption.entities,
    });
    return true;
  } catch (error) {
    if (telegramErrorCode(error) !== 400) {
      throw error;
    }
    return false;
  }
}

function telegramDelivery(api: Api, chatId: number, options: TelegramRuntimeOptions) {
  const typing = telegramTyping(options.token, chatId, options.fetcher);

  async function send(
    text: string,
    links: string[],
    language: string,
    chart?: ChartDelivery,
    progress = false,
  ) {
    const chunks = telegramReply(text, links, language, Boolean(chart));
    if (!chunks.length) {
      throw Error('Empty Telegram reply.');
    }
    if (chart?.reflection) {
      chunks.push(...telegramReply(chart.reflection, [], language));
    }
    for (const [index, chunk] of chunks.entries()) {
      if (chart && index < chart.sentParts) {
        continue;
      }
      const photo =
        chart && index === 0 && chunk.text.length <= 1024
          ? await sendStatistics(api, chatId, chart.data, language, chunk)
          : false;
      if (!photo) {
        await api.sendMessage(chatId, chunk.text, {
          entities: chunk.entities,
          link_preview_options: { is_disabled: true },
          disable_notification: progress || (Boolean(chart) && index > 0),
        });
      }
      if (progress || index + 1 < chunks.length) {
        typing.refresh();
        await chart?.checkpoint(index + 1);
      } else {
        typing.stop();
      }
    }
  }

  return {
    stop: typing.stop,
    send,
    telegram: {
      start: typing.start,
      progress: (text: string, links: string[], language: string) =>
        send(text, links, language, undefined, true),
    },
  };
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

async function handleMessage(
  ctx: Filter<Context, 'message:text' | 'message:voice' | 'message:audio'>,
  options: TelegramRuntimeOptions,
  ai: Ai,
) {
  const { services } = options;
  const senderId = String(ctx.from.id);
  const language = ctx.from.language_code ?? 'en';
  const command = ctx.message.text ?? '';
  // Resolve and bind the authenticated account once outside the model/tool layer.
  const accountService = await services.account(senderId, language);
  const delivery = telegramDelivery(ctx.api, ctx.chat.id, options);
  try {
    const turnId = `telegram-${ctx.update.update_id}`;
    const audio = ctx.message.voice ?? ctx.message.audio;
    const request: TelegramRequest = {
      id: turnId,
      chatId: String(ctx.chat.id),
      text: audio
        ? async () => {
            delivery.telegram.start();
            const spoken = await accountService.transcribe?.(audio);
            if (!spoken) {
              return null;
            }
            const text = [ctx.message.caption, spoken].filter(Boolean).join('\n');
            return text.length <= 4000 ? text : null;
          }
        : command,
      startTyping: delivery.telegram.start,
      reply: async (message, entities = []) => {
        await ctx.reply(message, { entities, link_preview_options: { is_disabled: true } });
      },
    };
    const text = accountService.prepareTelegram
      ? await accountService.prepareTelegram(request)
      : typeof request.text === 'string'
        ? request.text
        : await request.text();
    if (!text) {
      return;
    }
    await processScoringMessage({
      turnId,
      chatId: ctx.chat.id,
      text,
      bot: accountService,
      ai,
      ...(options.publicUrl ? { publicUrl: options.publicUrl } : {}),
      send: delivery.send,
      telegram: {
        ...delivery.telegram,
        preferAccountLanguage: Boolean(audio && accountService.voiceLanguageSet),
      },
    });
  } finally {
    delivery.stop();
  }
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
  privateBot.on(['message:text', 'message:voice', 'message:audio'], async (ctx) => {
    const command = ctx.message.text ?? '';
    const sender = ctx.from;
    const senderId = String(sender.id);
    const language = sender.language_code ?? 'en';
    const needsAgreement =
      !statsCommand.test(command) && (await services.registration?.required(senderId));
    if (needsAgreement) {
      await requestAgreement(ctx, options, senderId, language);
      return;
    }
    if (/^\/start(?:@\w+)?(?:\s|$)/.test(command)) {
      await ctx.reply(`${botText(language, 'activityHelp')}\n\n${linkCopy(language).hint}`);
      return;
    }
    if (statsCommand.test(command)) {
      const message = await services.stats?.(senderId, command);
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
    await handleMessage(ctx, options, ai);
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

import { sendParts, type ReplyProgress } from '../messaging/reply-progress.js';
import { DEFAULT_PUBLIC_URL, infoOrigin } from '../../../shared/config.js';
import { timestamp } from '../../core/clock.js';
import { hash, sameSecret } from '../../core/crypto.js';
import { statisticsPng } from './statistics-renderer.js';
import type { Context, Filter } from 'grammy/web';
import type { BotFullInfo } from 'grammy/types';
import { replyParts } from './reply.js';
import {
  createTelegramClient,
  type TelegramClient,
  reply,
  acknowledgeCallback,
  clearReplyKeyboard,
} from '../../integrations/telegram/client.js';
import type { AudioSource } from '../../integrations/messenger.js';
import type { Ai } from './ai-types.js';
import type { TelegramRequest } from './introduction.js';
import type { TelegramAudio } from '../../integrations/telegram/media.js';
import { botText } from '../../i18n/bot.js';
import {
  TELEGRAM_USER_ID,
  toActionableTelegramUpdate,
  type TelegramUpdateInput,
} from './schemas.js';
import { createXai, processScoringMessage, type ChartDelivery } from './scoring-agent.js';
import type { BotService } from './service.js';
import { linkCopy } from '../../../shared/i18n/bot-links.js';
import { createTelegramAuthComposer, type TelegramAuthService } from './telegram-auth.js';
import { createTelegramBot, unwrapBotError } from '../../integrations/telegram/api.js';

export interface TelegramBotServices {
  registration?: {
    controlOnly: boolean;
    required: (sender: string) => Promise<boolean>;
    accept: (sender: string, language: string) => Promise<void>;
  };
  auth: TelegramAuthService;
  account: (
    senderId: string,
    language: string,
  ) => Promise<
    BotService & {
      voiceLanguageSet?: boolean;
      transcribe?: (
        source: AudioSource<TelegramAudio>,
        audio: TelegramAudio,
      ) => Promise<string | null>;
      prepareTelegram?: (request: TelegramRequest) => Promise<string | null>;
    }
  >;
}

interface TelegramRuntimeOptions {
  deliveryId?: string;
  token: string;
  allowedIds: string[] | null;
  delivered?: () => void;
  services: TelegramBotServices;
  ai?: Ai;
  fetcher?: typeof fetch;
  publicUrl?: string;
  infoUrl?: string;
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

function telegramDelivery(client: TelegramClient, messageId: string) {
  const typing = client.typing(messageId);

  async function send(
    text: string,
    links: string[],
    language: string,
    chart?: ChartDelivery,
    progress?: ReplyProgress,
    interim = false,
  ) {
    const chunks = replyParts(text, links, language, Boolean(chart));
    if (!chunks.length) {
      throw Error('Empty Telegram reply.');
    }
    if (chart?.reflection) {
      chunks.push(...replyParts(chart.reflection, [], language));
    }
    await sendParts(chunks, progress, async (chunk, index) => {
      const png =
        chart && index === 0 && chunk.text.length <= 1024
          ? statisticsPng(chart.data, language)
          : null;
      const photo = png && (await client.photo(png, chunk.text, chunk.entities));
      if (!photo) {
        await client.text(chunk.text, chunk.entities, interim || (Boolean(chart) && index > 0));
      }
      if (interim || index + 1 < chunks.length) {
        typing.refresh();
      } else {
        typing.stop();
      }
    });
  }

  return {
    stop: typing.stop,
    send,
    telegram: {
      start: typing.start,
      progress: (text: string, links: string[], language: string) =>
        send(text, links, language, undefined, undefined, true),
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
  chatId: number,
  language: string,
) {
  const site = infoOrigin(options.publicUrl || DEFAULT_PUBLIC_URL, options.infoUrl);
  const links = ['/terms', '/privacy'].map((path) => new URL(path, site).href);
  const data = await agreementButton(options.token, String(chatId), timestamp() + 600);
  const client = createTelegramClient(ctx.api, chatId, options.token, options.fetcher);
  await client.buttons([botText(language, 'agreement'), ...links].join('\n\n'), [
    { title: botText(language, 'acceptTerms'), id: data },
  ]);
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
  const client = createTelegramClient(ctx.api, ctx.chat.id, options.token, options.fetcher);
  const delivery = telegramDelivery(client, String(ctx.message.message_id));
  try {
    const turnId = `telegram-${options.deliveryId ?? ctx.update.update_id}`;
    const audio = ctx.message.voice ?? ctx.message.audio;
    const request: TelegramRequest = {
      id: turnId,
      chatId: String(ctx.chat.id),
      text: audio
        ? async () => {
            delivery.telegram.start();
            const spoken = await accountService.transcribe?.(client, audio);
            if (!spoken) {
              return null;
            }
            const text = [ctx.message.caption, spoken].filter(Boolean).join('\n');
            return text.length <= 4000 ? text : null;
          }
        : command,
      startTyping: delivery.telegram.start,
      reply: (body, entities) => client.text(body, entities),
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
        ...(options.delivered ? { delivered: options.delivered } : {}),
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
  const bot = createTelegramBot(options);

  const privateBot = bot.filter((ctx) => isAllowedPrivateUpdate(ctx, options.allowedIds));
  // Authentication must run before account resolution so sign-in or linking never registers an account before consent.
  privateBot.use(createTelegramAuthComposer(services.auth));
  privateBot.callbackQuery(/^terms:(\d{10}):[a-f0-9]{32}$/, async (ctx) => {
    const registration = services.registration;
    const sender = String(ctx.from.id);
    const language = ctx.from.language_code ?? 'en';
    const expires = Number(ctx.match[1]);
    const expected = await agreementButton(options.token, sender, expires);
    await acknowledgeCallback(ctx);
    if (!registration || !sameSecret(ctx.callbackQuery.data, expected)) {
      return;
    }
    if (expires <= timestamp()) {
      await requestAgreement(ctx, options, ctx.from.id, language);
      return;
    }
    await registration.accept(sender, language);
    await clearReplyKeyboard(ctx);
    await reply(ctx, botText(language, 'activityHelp'));
  });
  privateBot.on(['message:text', 'message:voice', 'message:audio'], async (ctx) => {
    const command = ctx.message.text ?? '';
    const sender = ctx.from;
    const senderId = String(sender.id);
    const language = sender.language_code ?? 'en';
    const needsAgreement = await services.registration?.required(senderId);
    if (needsAgreement) {
      await requestAgreement(ctx, options, ctx.chat.id, language);
      return;
    }
    if (/^\/start(?:@\w+)?(?:\s|$)/.test(command)) {
      await reply(ctx, `${botText(language, 'activityHelp')}\n\n${linkCopy(language).hint}`);
      return;
    }
    // A first message can race acceptance or be redelivered after a failed prompt.
    // Once admitted as a control, never replay its text as a scoring request.
    if (services.registration?.controlOnly) {
      await reply(ctx, botText(language, 'activityHelp'));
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

  return { handle };
}

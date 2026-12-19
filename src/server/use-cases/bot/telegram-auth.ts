import { linkCopy } from '../../../shared/i18n/bot-links.js';
import {
  accountButton,
  accountCommand,
  formatBrowserDetails,
  type CommandReply,
} from './account-commands.js';
import { HttpError } from '../../../shared/errors.js';
import { Composer, InlineKeyboard, type Context } from 'grammy/web';
import type {
  TelegramAuthDecisionResult,
  TelegramAuthInspectResult,
} from '../auth/telegram-approval.js';
import {
  botText,
  telegramLinkConsent,
  telegramAuthCopy,
  telegramAuthErrorText,
} from './language.js';

export interface TelegramAuthService {
  account?: (sender: string, command: string, language: string) => Promise<CommandReply>;
  inspect(challenge: string, userId: string): Promise<TelegramAuthInspectResult>;
  decide(
    challenge: string,
    userId: string,
    decision: 'approve' | 'deny',
  ): Promise<TelegramAuthDecisionResult>;
}

const CALLBACK_PATTERN = /^auth:(approve|deny):([\w-]{43})$/;
const START_AUTH_COMMAND = /^\/start(?:@\w+)?\s+auth_/;
export const START_AUTH_PATTERN = /^\/start(?:@\w+)?\s+auth_([\w-]{43})$/;

function isClientAuthError(error: unknown): error is HttpError {
  return error instanceof HttpError && error.status >= 400 && error.status < 500;
}

export function formatAuthPrompt(result: TelegramAuthInspectResult, language: string): string {
  const info = result.metadata;
  const linking = result.purpose === 'link';
  const copy = telegramAuthCopy(language, result.purpose);
  const consent =
    linking && info.targetEmail ? `\n\n${telegramLinkConsent(language, info.targetEmail)}` : '';
  const details = formatBrowserDetails(info, language);
  const destination = info.dashboard ? `Daymerit · ${info.dashboard}\n` : '';
  return `${destination}${copy.title}${consent}\n\n${details}\n\n${copy.warning}`;
}

async function replyForAuthChallenge(
  ctx: Context,
  auth: TelegramAuthService,
  userId: string,
  initialLanguage: string,
  challenge: string,
): Promise<void> {
  let result: TelegramAuthInspectResult;
  try {
    result = await auth.inspect(challenge, userId);
  } catch (error) {
    if (!isClientAuthError(error)) {
      throw error;
    }
    await ctx.reply(telegramAuthErrorText(error, initialLanguage));
    return;
  }
  const language = result.metadata.uiLanguage || initialLanguage;
  const copy = telegramAuthCopy(language, result.purpose);
  if (result.status !== 'pending') {
    await ctx.reply(result.status === 'approved' ? copy.alreadyApproved : copy.alreadyDeclined);
    return;
  }
  if (result.choice) {
    await ctx.reply(linkCopy(language)[result.choice]);
    return;
  }
  const keyboard = new InlineKeyboard()
    .text(copy.approveButton, `auth:approve:${challenge}`)
    .text(copy.declineButton, `auth:deny:${challenge}`);
  await ctx.reply(formatAuthPrompt(result, language), { reply_markup: keyboard });
}

async function acknowledgeCallback(ctx: Context, text: string): Promise<void> {
  try {
    await ctx.answerCallbackQuery({ text, show_alert: true });
  } catch {
    /* Callback acknowledgement is best-effort once the decision is persisted or handled. */
  }
}

async function clearReplyKeyboard(ctx: Context, chatId: number, messageId: number): Promise<void> {
  if (messageId <= 0) {
    return;
  }
  try {
    await ctx.api.editMessageReplyMarkup(chatId, messageId, {
      reply_markup: new InlineKeyboard([]),
    });
  } catch {
    /* Keyboard removal is best-effort once the decision is persisted and acknowledged. */
  }
}

export function createTelegramAuthComposer(auth: TelegramAuthService): Composer<Context> {
  const composer = new Composer<Context>();

  const reply = async (ctx: Context, sender: string, command: string, language: string) => {
    const result = await auth.account?.(sender, command, language);
    if (!result) {
      return;
    }
    const keyboard = new InlineKeyboard();
    for (const button of result.buttons ?? []) {
      keyboard.text(button.title, button.id);
    }
    await ctx.reply(result.text, result.buttons ? { reply_markup: keyboard } : {});
  };
  composer
    .on('message:text')
    .hears(accountCommand, (ctx) =>
      reply(ctx, String(ctx.from.id), ctx.message.text, ctx.from.language_code ?? 'en'),
    );
  composer.callbackQuery(accountButton, async (ctx) => {
    const { message, from, data } = ctx.callbackQuery;
    if (!message) {
      return;
    }
    await ctx.answerCallbackQuery().catch(() => undefined);
    await reply(ctx, String(from.id), data, from.language_code ?? 'en');
    await clearReplyKeyboard(ctx, message.chat.id, message.message_id);
  });

  composer.callbackQuery(CALLBACK_PATTERN, async (ctx) => {
    const message = ctx.callbackQuery.message;
    if (!message) {
      return;
    }
    const decision = ctx.match[1] === 'approve' ? 'approve' : 'deny';
    const challenge = ctx.match[2] ?? '';
    const userId = String(ctx.callbackQuery.from.id);
    const language = ctx.callbackQuery.from.language_code ?? 'en';
    let text: string;
    try {
      const result = await auth.decide(challenge, userId, decision);
      const copy = telegramAuthCopy(result.uiLanguage || language, result.purpose);
      text = result.status === 'approved' ? copy.approved : copy.declined;
    } catch (error) {
      if (!isClientAuthError(error)) {
        throw error;
      }
      text = telegramAuthErrorText(error, language);
    }
    await acknowledgeCallback(ctx, text);
    await clearReplyKeyboard(ctx, message.chat.id, message.message_id);
  });

  composer.on('message:text').hears(START_AUTH_COMMAND, async (ctx) => {
    const sender = ctx.from;
    const initialLanguage = sender.language_code ?? 'en';
    const match = ctx.message.text.match(START_AUTH_PATTERN);
    if (!match) {
      await ctx.reply(botText(initialLanguage, 'activityHelp'));
      return;
    }
    await replyForAuthChallenge(ctx, auth, String(sender.id), initialLanguage, match[1] ?? '');
  });

  return composer;
}

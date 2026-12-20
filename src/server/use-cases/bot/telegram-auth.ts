import {
  reply,
  acknowledgeCallback,
  clearReplyKeyboard,
} from '../../integrations/telegram/client.js';
import { linkCopy } from '../../../shared/i18n/bot-links.js';
import {
  accountButton,
  accountCommand,
  formatAuthPrompt,
  type CommandReply,
} from './account-commands.js';
import { HttpError } from '../../../shared/errors.js';
import { Composer, type Context } from 'grammy/web';
import type {
  TelegramAuthDecisionResult,
  TelegramAuthInspectResult,
} from '../auth/telegram-approval.js';
import { botText, telegramAuthCopy, telegramAuthErrorText } from '../../i18n/bot.js';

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
    await reply(ctx, telegramAuthErrorText(error, initialLanguage));
    return;
  }
  const language = result.metadata.uiLanguage || initialLanguage;
  const copy = telegramAuthCopy(language, result.purpose);
  if (result.status !== 'pending') {
    await reply(ctx, result.status === 'approved' ? copy.alreadyApproved : copy.alreadyDeclined);
    return;
  }
  if (result.choice) {
    await reply(ctx, linkCopy(language)[result.choice]);
    return;
  }
  await reply(ctx, formatAuthPrompt(result, language), [
    { title: copy.approveButton, id: `auth:approve:${challenge}` },
    { title: copy.declineButton, id: `auth:deny:${challenge}` },
  ]);
}

export function createTelegramAuthComposer(auth: TelegramAuthService): Composer<Context> {
  const composer = new Composer<Context>();

  const replyToCommand = async (
    ctx: Context,
    sender: string,
    command: string,
    language: string,
  ) => {
    const result = await auth.account?.(sender, command, language);
    if (!result) {
      return;
    }
    await reply(ctx, result.text, result.buttons);
  };
  composer
    .on('message:text')
    .hears(accountCommand, (ctx) =>
      replyToCommand(ctx, String(ctx.from.id), ctx.message.text, ctx.from.language_code ?? 'en'),
    );
  composer.callbackQuery(accountButton, async (ctx) => {
    const { message, from, data } = ctx.callbackQuery;
    if (!message) {
      return;
    }
    await acknowledgeCallback(ctx);
    await replyToCommand(ctx, String(from.id), data, from.language_code ?? 'en');
    await clearReplyKeyboard(ctx);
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
    await clearReplyKeyboard(ctx);
  });

  composer.on('message:text').hears(START_AUTH_COMMAND, async (ctx) => {
    const sender = ctx.from;
    const initialLanguage = sender.language_code ?? 'en';
    const match = ctx.message.text.match(START_AUTH_PATTERN);
    if (!match) {
      await reply(ctx, botText(initialLanguage, 'activityHelp'));
      return;
    }
    await replyForAuthChallenge(ctx, auth, String(sender.id), initialLanguage, match[1] ?? '');
  });

  return composer;
}

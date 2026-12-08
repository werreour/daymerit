import { botText, telegramLinkTitle, telegramLinkConsent } from './language.js';
import { errorMessage } from '../http.js';
import { authResult } from './schemas.js';
import type { TelegramCall, TelegramUpdate } from '../types.js';
export async function handleTelegramUpdate(
  update: TelegramUpdate,
  {
    telegram,
    backend,
    allowedIds,
  }: {
    telegram: TelegramCall;
    backend: (challenge: string, action: string, data: Record<string, unknown>) => Promise<unknown>;
    allowedIds: string[] | null;
  },
) {
  const callback = update.callback_query,
    message = callback?.message ?? update.message,
    user = callback?.from ?? message?.from;
  if (
    !user ||
    !message ||
    message.chat.type !== 'private' ||
    (allowedIds && !allowedIds.includes(String(user.id)))
  )
    return;
  let language = user.language_code || 'en';
  const t = (index: number) => botText(language, index);
  if (callback) {
    const match = callback.data?.match(/^auth:(approve|deny):([\w-]{43})$/);
    if (!match) return;
    let text;
    try {
      const result = authResult.parse(
        await backend(match[2] || '', 'decide', { userId: String(user.id), decision: match[1] }),
      );
      text = t(result.status === 'approved' ? 16 : 17);
    } catch (error) {
      text =
        error instanceof Error && 'status' in error && error.status === 410
          ? t(22)
          : errorMessage(error);
    }
    await telegram('answerCallbackQuery', {
      callback_query_id: callback.id,
      text,
      show_alert: true,
    });
    await telegram('editMessageReplyMarkup', {
      chat_id: message.chat.id,
      message_id: message.message_id,
      reply_markup: { inline_keyboard: [] },
    });
    return;
  }
  const match = message.text?.match(/^\/start(?:@\w+)?\s+auth_([\w-]{43})$/);
  if (!match) {
    if (message.text?.startsWith('/start'))
      await telegram('sendMessage', { chat_id: message.chat.id, text: t(20) });
    return;
  }
  let result;
  try {
    result = authResult.parse(
      await backend(match[1] || '', 'inspect', { userId: String(user.id) }),
    );
  } catch (error) {
    await telegram('sendMessage', {
      chat_id: message.chat.id,
      text:
        error instanceof Error && 'status' in error && error.status === 410
          ? t(22)
          : errorMessage(error),
    });
    return;
  }
  if (result.metadata?.uiLanguage) language = result.metadata.uiLanguage;
  if (result.status !== 'pending') {
    await telegram('sendMessage', {
      chat_id: message.chat.id,
      text: t(result.status === 'approved' ? 18 : 19),
    });
    return;
  }
  const info = result.metadata || {};
  const values = [
    info.host,
    new Date(result.createdAt || 0).toISOString(),
    [info.city, info.region, info.country].filter(Boolean).join(', '),
    info.ip,
    info.network,
    info.userAgent,
    info.platform,
    info.browserTimezone,
    info.timezone,
    info.language,
    info.screen,
  ];
  const lines = [
    result.purpose === 'link' ? telegramLinkTitle(language) : t(0),
    ...(result.purpose === 'link' && info.targetEmail
      ? ['', telegramLinkConsent(language, info.targetEmail)]
      : []),
    '',
    ...values.map((value, i) => t(i + 1) + ' · ' + (value || t(12))),
    '',
    t(13),
  ];
  await telegram('sendMessage', {
    chat_id: message.chat.id,
    text: lines.join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          { text: t(14), callback_data: 'auth:approve:' + match[1] },
          { text: t(15), callback_data: 'auth:deny:' + match[1] },
        ],
      ],
    },
  });
}

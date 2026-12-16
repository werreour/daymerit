import type { CallbackQuery, Chat, Message, Update, User } from 'grammy/types';
import { z } from 'zod';

export const TELEGRAM_USER_ID = /^[1-9]\d{0,19}$/;

const telegramUser = z.looseObject({
  id: z.int().positive(),
  is_bot: z.boolean().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  language_code: z.string().optional(),
});

const telegramChat = z.looseObject({
  id: z.int(),
  type: z.string(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
});

const telegramAudio = z.object({
  file_id: z.string().min(1).max(1024),
  file_unique_id: z.string().min(1).max(1024),
  duration: z.int().nonnegative(),
  file_size: z.int().nonnegative().optional(),
});

const telegramMessage = z.looseObject({
  voice: telegramAudio.optional(),
  audio: telegramAudio.optional(),
  caption: z.string().max(4096).optional(),
  chat: telegramChat,
  from: telegramUser.optional(),
  text: z.string().max(4096).optional(),
  message_id: z.int().optional(),
  date: z.int().optional(),
});

const telegramCallbackQuery = z.looseObject({
  id: z.string(),
  from: telegramUser,
  message: telegramMessage.optional(),
  chat_instance: z.string().optional(),
  data: z.string().optional(),
});

export const telegramUpdate = z.looseObject({
  update_id: z.int().nonnegative(),
  message: telegramMessage.optional(),
  callback_query: telegramCallbackQuery.optional(),
});

export type ParsedTelegramUpdate = z.infer<typeof telegramUpdate>;
export type TelegramUpdateInput = Update | z.input<typeof telegramUpdate>;

export interface ActionableTelegramUpdate {
  update: Update;
  chatId: number;
  senderId: string;
  languageCode: string | undefined;
}

type ParsedUser = z.infer<typeof telegramUser>;
type ParsedChat = z.infer<typeof telegramChat>;
type ParsedMessage = z.infer<typeof telegramMessage>;
type ParsedCallback = z.infer<typeof telegramCallbackQuery>;

function isValidPrivateSender(sender: ParsedUser, chat: ParsedChat): boolean {
  if (sender.is_bot === true || chat.type !== 'private' || chat.id !== sender.id) {
    return false;
  }
  return TELEGRAM_USER_ID.test(String(sender.id));
}

function toTelegramUser(user: ParsedUser): User {
  return {
    id: user.id,
    is_bot: user.is_bot ?? false,
    first_name: user.first_name ?? '',
    ...(user.last_name !== undefined ? { last_name: user.last_name } : {}),
    ...(user.username !== undefined ? { username: user.username } : {}),
    ...(user.language_code !== undefined ? { language_code: user.language_code } : {}),
  };
}

function toPrivateChat(chat: ParsedChat): Chat.PrivateChat {
  return {
    id: chat.id,
    type: 'private',
    first_name: chat.first_name ?? '',
    ...(chat.last_name !== undefined ? { last_name: chat.last_name } : {}),
    ...(chat.username !== undefined ? { username: chat.username } : {}),
  };
}

function toPrivateCallbackUpdate(
  updateId: number,
  callback: ParsedCallback,
): ActionableTelegramUpdate | null {
  const message = callback.message;
  if (!message || !isValidPrivateSender(callback.from, message.chat)) {
    return null;
  }
  const chat = toPrivateChat(message.chat);
  const from = toTelegramUser(callback.from);
  const callbackMessage: Message = {
    message_id: message.message_id ?? 0,
    date: message.date ?? 0,
    chat,
    ...(message.from ? { from: toTelegramUser(message.from) } : {}),
    ...(message.text !== undefined ? { text: message.text } : {}),
  };
  const query: CallbackQuery = {
    id: callback.id,
    from,
    message: callbackMessage,
    chat_instance: callback.chat_instance ?? '',
    ...(callback.data !== undefined ? { data: callback.data } : {}),
  };
  return {
    update: { update_id: updateId, callback_query: query },
    chatId: chat.id,
    senderId: String(from.id),
    languageCode: from.language_code,
  };
}

function toPrivateMessageUpdate(
  updateId: number,
  message: ParsedMessage,
): ActionableTelegramUpdate | null {
  if (
    !message.from ||
    [message.text, message.audio, message.voice].filter((value) => value !== undefined).length !== 1
  ) {
    return null;
  }
  if (!isValidPrivateSender(message.from, message.chat)) {
    return null;
  }
  const chat = toPrivateChat(message.chat);
  const from = toTelegramUser(message.from);
  const media = message.voice ?? message.audio;
  const audio = media && {
    file_id: media.file_id,
    file_unique_id: media.file_unique_id,
    duration: media.duration,
    ...(media.file_size !== undefined ? { file_size: media.file_size } : {}),
  };
  const textMessage: Message & Update.NonChannel = {
    message_id: message.message_id ?? 0,
    date: message.date ?? 0,
    chat,
    from,
    ...(message.text !== undefined ? { text: message.text } : {}),
    ...(audio && message.voice ? { voice: audio } : {}),
    ...(audio && message.audio ? { audio } : {}),
    ...(audio && message.caption ? { caption: message.caption } : {}),
  };
  return {
    update: { update_id: updateId, message: textMessage },
    chatId: chat.id,
    senderId: String(from.id),
    languageCode: from.language_code,
  };
}

// Validates untrusted webhook JSON and adapts partial synthetic test fixtures
// into a strictly typed grammY Update without unsafe casts or fabricated profiles.
export function toActionableTelegramUpdate(
  input: TelegramUpdateInput | ParsedTelegramUpdate,
): ActionableTelegramUpdate | null {
  const parsed = telegramUpdate.safeParse(input);
  if (!parsed.success || !Number.isSafeInteger(parsed.data.update_id)) {
    return null;
  }
  const { update_id: updateId, message, callback_query: callback } = parsed.data;
  if (message && callback) {
    return null;
  }
  if (callback) {
    return toPrivateCallbackUpdate(updateId, callback);
  }
  if (message) {
    return toPrivateMessageUpdate(updateId, message);
  }
  return null;
}

import type { MessageEntity } from 'grammy/types';
import { sliceSafe } from '../../../shared/text.js';
import { formatDateTimeInZone, isValidTimeZone } from '../../../shared/time-zone.js';
import { timestamp } from '../../core/clock.js';
import type { User } from '../../core/types.js';
import type { BotStore } from '../../models/bot.js';
import type { IntroductionAi } from './ai-types.js';
import { telegramIntroductionCopy } from './language.js';
import { checkpointTelegramDelivery, telegramReply } from './telegram-reply.js';

export interface TelegramRequest {
  id: string;
  chatId: string;
  text: string | (() => Promise<string | null>);
  startTyping: () => void;
  reply: (text: string, entities?: MessageEntity[]) => Promise<void>;
}

export function introductionMessage(language: string, text?: string) {
  const copy = telegramIntroductionCopy(language);
  const sections: string[] = [copy.hello, copy.entry, copy.history, copy.recap];
  if (!text) {
    sections.push(copy.invite);
  }
  const prefix = sections.join('\n\n');
  const [body] = telegramReply(prefix, [], language);
  if (!body) {
    throw Error('Missing Telegram introduction.');
  }
  if (!text) {
    return body;
  }
  // Format only trusted copy. Keep the user's text literal, including Markdown and URLs.
  const quote = text.length > 1500 ? `${sliceSafe(text, 1500)}…` : text;
  const before = `${body.text}\n\n`;
  const entities = body.entities;
  if (quote.trim()) {
    entities.push({ type: 'blockquote', offset: before.length, length: quote.length });
  }
  return { text: `${before}${quote}\n\n${copy.confirm}`, entities };
}

function expired(sent: number | null, zone: string | null) {
  if (!sent || timestamp() - sent >= 3600) {
    return true;
  }
  if (!isValidTimeZone(zone)) {
    return false;
  }
  return (
    formatDateTimeInZone(new Date(sent * 1000), zone).slice(0, 10) !==
    formatDateTimeInZone(new Date(), zone).slice(0, 10)
  );
}

async function replyOnce(
  store: BotStore,
  request: TelegramRequest,
  text: string,
  reply: { text: string; entities?: MessageEntity[] },
  releaseOnFailure = false,
) {
  const { id, chatId } = request;
  const turn = await store.createOrReadTurn(id, chatId, text);
  if (!turn.delivered) {
    try {
      await request.reply(reply.text, reply.entities);
    } catch (error) {
      if (releaseOnFailure) {
        await store.introductions.release(id);
      }
      throw error;
    }
    await checkpointTelegramDelivery(() =>
      store.updateTurnState({
        id,
        reply: reply.text,
        state: [],
        delivered: true,
        memorySaved: true,
      }),
    );
  }
  return null;
}

async function openingTask(
  store: BotStore,
  ai: IntroductionAi,
  id: string,
  chatId: string,
  text: string,
) {
  // A returning user may be answering a question sent just before the upgrade.
  const thread = await store.readLatestRecentThread(chatId);
  const previous = thread && (await store.readRecentReplies(thread.id, id, 1));
  return ai.hasIntroductionTask(text, previous?.[0]?.reply);
}

// Neither classifier can rewrite the request or invoke tools. Only the
// user's own words reach the scoring agent after confirmation.
export async function prepareTelegramMessage(
  store: BotStore,
  profile: User,
  request: TelegramRequest,
  ai: IntroductionAi,
  renew: () => Promise<void>,
): Promise<string | null> {
  const { id, chatId } = request;
  const existing = await store.readTurn(id);
  if (existing && existing.chat_id !== chatId) {
    throw Error('Telegram chat changed.');
  }
  if (existing?.delivered && existing.memory_saved) {
    return null;
  }
  if (existing?.thread_id || existing?.reply || (existing && existing.state !== '[]')) {
    return existing.user_text;
  }
  const text =
    existing?.user_text ?? (typeof request.text === 'string' ? request.text : await request.text());
  const copy = telegramIntroductionCopy(profile.language);
  if (!text) {
    await request.reply(copy.audioFailed);
    return null;
  }
  let intro = await store.introductions.read();
  if (intro?.answer_id && intro.answer_id !== id) {
    return text;
  }
  if (intro?.answer_id === id && intro.decision === 'confirm') {
    // Older versions could persist a decision without its amended text.
    return existing?.user_text ?? replyOnce(store, request, text, { text: copy.expired });
  }
  let original = intro && (await store.readTurn(intro.turn_id));
  if (intro && original?.completed_at && !original.delivered && !intro.answer_id) {
    await store.introductions.release(intro.turn_id);
    intro = undefined;
  }
  if (!intro) {
    await store.createOrReadTurn(id, chatId, text);
    request.startTyping();
    const pending = await openingTask(store, ai, id, chatId, text);
    await renew();
    intro = await store.introductions.claim(id, pending);
    original = await store.readTurn(intro.turn_id);
  }
  if (intro.turn_id === id) {
    const message = introductionMessage(profile.language, intro.answer_id ? undefined : text);
    return replyOnce(store, request, text, message, intro.answer_id === id);
  }
  if (original && !original.delivered) {
    throw Error('Telegram introduction is still being delivered.');
  }
  const respond = (message: string) => replyOnce(store, request, text, { text: message });
  if (intro.decision) {
    return intro.decision === 'replace'
      ? text
      : respond(intro.decision === 'cancel' ? copy.cancelled : copy.expired);
  }
  request.startTyping();
  // Only a clarification creates an answer turn while the choice is still
  // pending. A retry must not turn that question into permission to write.
  const intent = existing ? 'clarify' : await ai.classifyIntroduction(text);
  await renew();
  const valid =
    original && original.chat_id === chatId && !expired(original.completed_at, profile.time_zone);
  if (intent === 'clarify' && valid) {
    return respond(copy.clarify);
  }
  const combined =
    intent === 'amend' ? `${original?.user_text ?? ''}\n\n${text}` : original?.user_text;
  const decision =
    intent === 'replace' || intent === 'cancel'
      ? intent
      : valid && combined && combined.length <= 4000
        ? { chatId, text: combined }
        : 'expired';
  const saved = await store.introductions.decide(intro.turn_id, id, decision);
  if (saved?.answer_id !== id) {
    return respond(copy.expired);
  }
  if (saved.decision === 'replace') {
    return text;
  }
  if (saved.decision === 'confirm') {
    const confirmed = await store.readTurn(id);
    if (confirmed?.chat_id === chatId) {
      return confirmed.user_text;
    }
  }
  return respond(saved.decision === 'cancel' ? copy.cancelled : copy.expired);
}

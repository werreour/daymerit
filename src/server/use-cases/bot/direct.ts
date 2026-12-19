import { linkCopy } from '../../../shared/i18n/bot-links.js';
import { HttpError } from '../../../shared/errors.js';
import type { Env } from '../../core/types.js';
import type { DiscordConfig, WhatsAppConfig } from '../../core/messenger.js';
import { BotStore } from '../../models/bot.js';
import { recordCharge } from '../../models/usage.js';
import { findUser } from '../../models/users.js';
import { inspectTelegramAuth, decideTelegramAuth } from '../auth/telegram-approval.js';
import { formatAuthPrompt } from './telegram-auth.js';
import { telegramAuthCopy, telegramAuthErrorText } from './language.js';
import { prepareTelegramMessage } from './introduction.js';
import { createXai, processScoringMessage } from './scoring-agent.js';
import { createDirectBotService } from './service.js';
import { transcribeMessengerAudio } from './transcription.js';
import type { WhatsAppClient } from './whatsapp-client.js';
import type { DiscordClient } from './discord-client.js';
export async function approval(
  turn: {
    env: Env;
    client: Pick<WhatsAppClient, 'text' | 'buttons'>;
    senderId: string;
  },
  challenge: string,
  decision?: string,
  fallbackLanguage = 'en',
) {
  const { env, client, senderId } = turn;
  const adapt = (copy: string) =>
    copy.replaceAll('Telegram', senderId.startsWith('dc:') ? 'Discord' : 'WhatsApp');
  let lang = fallbackLanguage;
  try {
    const result = await inspectTelegramAuth(env, challenge, senderId);
    lang = result.metadata.uiLanguage || lang;
    const copy = telegramAuthCopy(lang, result.purpose);
    if (result.status !== 'pending') {
      await client.text(
        adapt(result.status === 'approved' ? copy.alreadyApproved : copy.alreadyDeclined),
      );
      return;
    }
    if (result.choice && decision !== 'deny') {
      await client.text(linkCopy(lang)[result.choice]);
      return;
    }
    if (decision) {
      const saved = await decideTelegramAuth(env, challenge, senderId, decision);
      await client.text(adapt(saved.status === 'approved' ? copy.approved : copy.declined));
      return;
    }
    const short = telegramAuthCopy(lang, 'reauth');
    await client.buttons(adapt(formatAuthPrompt(result, lang)), [
      {
        title: short.approveButton.length <= 20 ? short.approveButton : '✓',
        id: `approve:${challenge}`,
      },
      {
        title: copy.declineButton.length <= 20 ? copy.declineButton : '✕',
        id: `deny:${challenge}`,
      },
    ]);
  } catch (error) {
    if (!(error instanceof HttpError) || error.status >= 500) {
      throw error;
    }
    await client.text(adapt(telegramAuthErrorText(error, lang)));
  }
}
export async function scoreDirect(
  turn: {
    env: Env;
    channel: 'whatsapp' | 'discord';
    delivered: () => void;
    config: WhatsAppConfig | DiscordConfig;
    senderId: string;
    client: WhatsAppClient | DiscordClient;
    renew: () => Promise<void>;
    fetcher: typeof fetch;
    message: { id: string } & (
      { type: 'text'; text: { body: string } } | { type: 'audio'; audio: { id: string } }
    );
  },
  accountId: string,
  delivery: string,
) {
  const { env, config, message, senderId, client, renew, fetcher } = turn;
  const profile = await findUser(env, accountId, true);
  if (!profile) {
    throw Error('Invalid scoring request');
  }
  const { channel } = turn;
  const store = new BotStore(env, accountId, channel, { deliveryId: delivery });
  const onResponse = (payload: unknown) => recordCharge(store.usage, payload);
  const ai = createXai({
    key: config.key,
    fetcher,
    beforeRequest: renew,
    onResponse,
    ...(env.XAI_MODEL ? { model: env.XAI_MODEL } : {}),
    ...(env.XAI_ROUTER_MODEL ? { routerModel: env.XAI_ROUTER_MODEL } : {}),
  });
  const typing = client.typing(message.id);
  const turnId = `${channel}-${delivery.replace(/^-/, '')}`;
  try {
    typing.start();
    const text = await prepareTelegramMessage(
      store,
      profile,
      {
        id: turnId,
        chatId: senderId,
        startTyping: () => typing.start(),
        text:
          message.type === 'text'
            ? message.text.body
            : () =>
                transcribeMessengerAudio(config, message.audio.id, fetcher, {
                  language: profile.language,
                  voiceLanguage: profile.voice_language,
                  select: ai.selectTranscript,
                  renew,
                  onResponse,
                }),
        reply: (body, entities = []) => client.text(client.format(body, entities)),
      },
      ai,
      renew,
    );
    if (!text) {
      return;
    }
    await processScoringMessage({
      turnId,
      chatId: senderId,
      text,
      bot: createDirectBotService(store, profile, renew),
      ai,
      publicUrl: env.PUBLIC_URL,
      send: async (...args) => {
        await client.reply(...args);
        typing.stop();
      },
      telegram: {
        delivered: turn.delivered,
        channel,
        preferAccountLanguage: Boolean(message.type === 'audio' && profile.voice_language),
        start: () => typing.start(),
        progress: async (...args) => {
          await client.reply(...args);
          typing.refresh();
        },
      },
    });
  } finally {
    typing.stop();
  }
}

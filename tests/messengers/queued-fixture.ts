import { receiveDelivery } from '../../src/server/models/deliveries.js';
import assert from 'node:assert/strict';
import { timestamp } from '../../src/server/core/clock.js';
import { whatsappConfig, type Messenger } from '../../src/server/core/messenger.js';
import type { Env } from '../../src/server/core/types.js';
import { consumeScoring } from '../../src/server/http/scoring-queue.js';
import { BotStore } from '../../src/server/models/bot.js';
import { enqueueScoring } from '../../src/server/models/scoring-work.js';
import {
  acceptMessengerRegistration,
  messengerRegistration,
} from '../../src/server/models/users.js';
import { discordSender } from '../../src/server/core/messenger.js';
import { identity } from '../../src/server/use-cases/bot/whatsapp.js';
import { botLimitEntry } from '../../src/server/use-cases/messaging/intake.js';
import { fixture } from '../support.js';

export const channels = ['telegram', 'whatsapp', 'discord'] as const;

async function incoming(channel: Messenger, env: Env, language: string) {
  const text = 'I walked';
  if (channel === 'telegram') {
    const from = { id: 123, language_code: language };
    return {
      senderId: '123',
      message: { date: timestamp(), text, from, chat: { id: 123, type: 'private' } },
    };
  }
  const body = { id: '12345678901234567', type: 'text', text: { body: text } } as const;
  if (channel === 'discord') {
    const app = '12345678901234568';
    Object.assign(env, {
      DISCORD_APPLICATION_ID: app,
      DISCORD_PUBLIC_KEY: 'a'.repeat(64),
      DISCORD_BOT_TOKEN: 'mock',
      DISCORD_GATEWAY: {},
    });
    const author = '12345678901234569';
    const senderId = await discordSender(app, author);
    return {
      senderId,
      message: {
        ...body,
        discord: true,
        author,
        channel: '22345678901234567',
        timestamp: timestamp(),
      },
    };
  }
  Object.assign(env, {
    WHATSAPP_ACCESS_TOKEN: 'mock',
    WHATSAPP_APP_SECRET: 'mock',
    WHATSAPP_VERIFY_TOKEN: 'v'.repeat(48),
    WHATSAPP_PHONE_NUMBER_ID: '123',
    WHATSAPP_PHONE_NUMBER: '15550102030',
    WHATSAPP_BUSINESS_ACCOUNT_ID: '444',
  });
  const config = whatsappConfig(env);
  assert.ok(config);
  const message = { ...body, from: '15551000000', timestamp: String(timestamp()) };
  const { senderId } = await identity(config, message);
  return { senderId, message };
}

export async function queued(channel: Messenger, language = 'en') {
  const { env, sqlite } = fixture();
  const jobs: unknown[] = [];
  env.XAI_API_KEY = 'mock';
  env.SCORING_QUEUE = {
    async send(job) {
      jobs.push(job);
      return { metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } } };
    },
  };
  const { senderId, message } = await incoming(channel, env, language);
  await acceptMessengerRegistration(env, senderId, language);
  const profile = await messengerRegistration(env, senderId);
  assert.ok(profile?.accepted);
  const store = new BotStore(env, profile.id, channel);
  await store.introductions.claim('intro-fixture');
  await store.introductions.decide('intro-fixture', 'answer-fixture', 'replace');
  const deliveryId = await receiveDelivery(env, channel, '0:123');
  const update = { update_id: channel === 'telegram' ? 123 : deliveryId, message };
  await enqueueScoring(
    env,
    { deliveryId, accountId: profile.id, senderId, update },
    botLimitEntry('scoring', senderId),
  );
  assert.equal(jobs.length, 1);
  return {
    env,
    sqlite,
    store,
    senderId,
    run: (provider: typeof fetch) => consumeScoring(env, jobs[0], provider),
  };
}

export function modelReply(text: string) {
  return Response.json({
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  });
}

export function isReply(url: string, init?: RequestInit) {
  return (
    (url.endsWith('/sendMessage') || url.endsWith('/messages')) &&
    typeof init?.body === 'string' &&
    !init.body.includes('"status":"read"')
  );
}

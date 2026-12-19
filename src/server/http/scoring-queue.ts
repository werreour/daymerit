import { scoringConsumer } from '../use-cases/messaging/consume.js';
import { consumeDiscord } from './webhooks/discord.js';
import { consumeTelegram } from './webhooks/telegram.js';
import { consumeWhatsApp } from './webhooks/whatsapp.js';

export const consumeScoring = scoringConsumer({
  telegram: consumeTelegram,
  whatsapp: consumeWhatsApp,
  discord: consumeDiscord,
});

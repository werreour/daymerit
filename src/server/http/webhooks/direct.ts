import { type DiscordConfig, type WhatsAppConfig } from '../../core/messenger.js';
import type { Env } from '../../core/types.js';
import { enqueueScoring, type PendingScoring } from '../../models/scoring-work.js';
import { claimDeliveryLease } from '../../models/deliveries.js';
import { findUser, messengerRegistration } from '../../models/users.js';
import { botText } from '../../use-cases/bot/language.js';
import { executeDelivery, type Execution } from '../../use-cases/messaging/execute.js';
import { handleControl, isControl, type Incoming } from '../../use-cases/bot/whatsapp.js';
import { WhatsAppClient, WhatsAppError } from '../../use-cases/bot/whatsapp-client.js';
import { botLimitEntry, notifyLimit } from '../../use-cases/messaging/intake.js';

import { scoreDirect } from '../../use-cases/bot/direct.js';
import {
  DiscordError,
  DiscordClient,
  type DiscordMessage,
} from '../../use-cases/bot/discord-client.js';

type Delivery = (
  | { channel: 'whatsapp'; config: WhatsAppConfig; message: Incoming }
  | { channel: 'discord'; config: DiscordConfig; message: DiscordMessage }
) & {
  env: Env;
  fetcher: typeof fetch;
  senderId: string;
  address: string;
  id: string;
};
async function replyLanguage(d: Delivery, owner?: string) {
  const id = owner ?? (await messengerRegistration(d.env, d.senderId))?.id;
  const user = id ? await findUser(d.env, id, true) : null;
  return user?.language ?? 'en';
}

async function run(d: Delivery, execution: Execution, work?: PendingScoring, language?: string) {
  const { fetcher, renew } = execution;
  await renew();
  if (
    work &&
    d.message.type !== 'interactive' &&
    (d.channel === 'discord' || !isControl(d.message))
  ) {
    const client = clientFor(d, fetcher, renew);
    await scoreDirect(
      {
        ...execution,
        channel: d.channel,
        env: d.env,
        config: d.config,
        client,
        message: d.message,
        senderId: d.senderId,
      },
      work.user_id,
      d.id,
    );
  } else if (d.channel === 'whatsapp') {
    const client = new WhatsAppClient(d.config, d.address, fetcher, renew);
    await handleControl({ ...d, client, fetcher, renew }, language);
  }
}

export async function execute(d: Delivery, work?: PendingScoring, language?: string) {
  const result = await executeDelivery({
    ...d,
    work,
    kind: work ? 'scoring' : 'control',
    run: (execution) => run(d, execution, work, language),
    async notify(key, fetcher) {
      const locale = language ?? (await replyLanguage(d, work?.user_id));
      const client = clientFor(d, fetcher, async () => {});
      await client.text(botText(locale, key));
    },
    classify(cause) {
      const provider = cause instanceof WhatsAppError || cause instanceof DiscordError;
      return {
        cause,
        terminal: provider && [400, 403, 404].includes(cause.status),
        silent: provider,
      };
    },
  });
  return result === 'settled';
}

function clientFor(d: Delivery, fetcher: typeof fetch, renew: () => Promise<void>) {
  return d.channel === 'discord'
    ? new DiscordClient(d.config, d.address, fetcher, renew)
    : new WhatsAppClient(d.config, d.address, fetcher, renew);
}

export async function receiveDirect(
  delivery: Delivery,
  registered?: { id: string; accepted: boolean },
) {
  const { env, senderId, id, message } = delivery;
  const current = registered ?? (await messengerRegistration(env, senderId));
  if (current?.accepted && (delivery.channel === 'discord' || !isControl(message))) {
    const result = await enqueueScoring(
      env,
      { deliveryId: id, senderId, accountId: current.id, update: { update_id: id, message } },
      botLimitEntry('scoring', senderId),
    );
    if (result && result !== 'inline') {
      await notifyLimit(env, 'scoring', senderId, result.retryAfter, async () => {
        const client = clientFor(delivery, delivery.fetcher, async () => {});
        const locale = await replyLanguage(delivery, current.id);
        await client.text(botText(locale, 'rateLimited'));
      });
    }
    if (result !== 'inline') {
      return true;
    }
  }
  if (delivery.channel === 'discord') {
    // Unlinking between registration and queue admission can leave a receipt
    // without work. Discord has no inline control message to settle it.
    const claimed = await claimDeliveryLease(env.DB, id);
    if ('outcome' in claimed) {
      return claimed.outcome === 'settled';
    }
    return claimed.lease.release(true);
  }
  const user = current?.accepted ? await findUser(env, current.id, true) : null;
  return execute(delivery, undefined, user?.language);
}

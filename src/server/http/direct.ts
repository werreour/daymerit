import { type DiscordConfig, type WhatsAppConfig } from '../core/messenger.js';
import type { Env } from '../core/types.js';
import { assertScoringOwner, enqueueScoring, type PendingScoring } from '../models/scoring-work.js';
import { claimDeliveryLease, MAX_DELIVERY_ATTEMPTS } from '../models/telegram-deliveries.js';
import { findUser, telegramRegistration } from '../models/users.js';
import { botText } from '../use-cases/bot/language.js';
import { BotExecutionLimitError, PostDeliveryError } from '../use-cases/bot/scoring-agent.js';
import { handleControl, isControl, type Incoming } from '../use-cases/bot/whatsapp.js';
import { WhatsAppClient, WhatsAppError } from '../use-cases/bot/whatsapp-client.js';
import {
  admitBotUpdateRateLimit,
  botLimitEntry,
  shouldSendBotRateLimitNotice,
  type BotRateLimitKind,
} from './middlewares/rate-limit.js';

import { scoreDirect } from '../use-cases/bot/direct.js';
import {
  DiscordError,
  DiscordClient,
  type DiscordMessage,
} from '../use-cases/bot/discord-client.js';
export interface Delivery {
  env: Env;
  config: WhatsAppConfig | DiscordConfig;
  fetcher: typeof fetch;
  message: Incoming | DiscordMessage;
  senderId: string;
  address: string;
  id: number;
}
async function replyLanguage(d: Delivery, owner?: string) {
  const id = owner ?? (await telegramRegistration(d.env, d.senderId))?.id;
  const user = id ? await findUser(d.env, id, true) : null;
  return user?.language ?? 'en';
}
async function limited(d: Delivery, kind: BotRateLimitKind, seconds: number) {
  const notify = await shouldSendBotRateLimitNotice(d.env, kind, d.senderId, seconds);
  if (notify) {
    const client = clientFor(d, d.fetcher, async () => {});
    const language = await replyLanguage(d);
    await client.text(botText(language, 'rateLimited')).catch(() => undefined);
  }
}
async function notifyControlLimit(d: Delivery, released: boolean, retryAfter: number) {
  if (released) {
    await limited(d, 'control', retryAfter);
  }
  return released;
}
export async function execute(d: Delivery, work?: PendingScoring, language?: string) {
  const { env, config, id, message, senderId, fetcher: send } = d;
  const claimed = await claimDeliveryLease(env.DB, id);
  if ('outcome' in claimed) {
    return claimed.outcome === 'settled';
  }
  const { lease } = claimed;
  const deadline = AbortSignal.timeout(120000);
  const renew = async () => {
    deadline.throwIfAborted();
    if (work) {
      await assertScoringOwner(env, work);
    }
    await lease.renew();
  };
  const fetcher: typeof fetch = (url, init) =>
    // The native Workers fetch rejects a method call with a custom receiver.
    send(url, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
    });
  const client = clientFor(d, fetcher, renew);

  try {
    if (!claimed.rateAdmitted) {
      const admission = await admitBotUpdateRateLimit(env, id, lease.attempt, 'control', senderId);
      if (admission.status === 'lease_lost') {
        return lease.isSettled();
      }
      if (admission.status === 'rate_limited') {
        const released = await lease.release(true);
        return notifyControlLimit(d, released, admission.retryAfter);
      }
    }
    await renew();
    if (work && message.type !== 'interactive' && ('discord' in message || !isControl(message))) {
      await scoreDirect(
        { env, config, client, fetcher, renew, message, senderId },
        work.user_id,
        id,
      );
    } else if (
      client instanceof WhatsAppClient &&
      'businessId' in config &&
      !('discord' in message)
    ) {
      await handleControl({ env, config, client, fetcher, renew, message, senderId }, language);
    }
    return await lease.complete();
  } catch (error) {
    const terminal =
      lease.attempt >= MAX_DELIVERY_ATTEMPTS ||
      error instanceof BotExecutionLimitError ||
      ((error instanceof WhatsAppError || error instanceof DiscordError) &&
        [400, 403, 404].includes(error.status));
    console.error('Messenger delivery failed', {
      attempt: lease.attempt,
      kind: error instanceof Error ? error.name : 'unknown',
      status:
        error instanceof WhatsAppError || error instanceof DiscordError ? error.status : undefined,
      code: error instanceof WhatsAppError ? error.code : undefined,
      destination:
        'appId' in config ? 'discord' : d.address.includes('.') ? 'business-scoped' : 'phone',
    });
    if (
      terminal &&
      !(error instanceof PostDeliveryError) &&
      !(error instanceof WhatsAppError) &&
      !(error instanceof DiscordError)
    ) {
      const locale = language ?? (await replyLanguage(d, work?.user_id).catch(() => 'en'));
      await client.text(botText(locale, 'requestFailed')).catch(() => undefined);
    }
    const released = await lease.release(terminal);
    return released && terminal;
  }
}

function clientFor(d: Delivery, fetcher: typeof fetch, renew: () => Promise<void>) {
  return 'appId' in d.config
    ? new DiscordClient(d.config, d.address, fetcher, renew)
    : new WhatsAppClient(d.config, d.address, fetcher, renew);
}

export async function receiveDirect(
  delivery: Delivery,
  registered?: { id: string; accepted: boolean },
) {
  const { env, senderId, id, message } = delivery;
  const current = registered ?? (await telegramRegistration(env, senderId));
  if (current?.accepted && ('discord' in message || !isControl(message))) {
    const result = await enqueueScoring(
      env,
      { senderId, accountId: current.id, update: { update_id: id, message } },
      botLimitEntry('scoring', senderId),
    );
    if (result && result !== 'inline') {
      await limited(delivery, 'scoring', result.retryAfter);
    }
    if (result !== 'inline') {
      return true;
    }
  }
  if ('discord' in message) {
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

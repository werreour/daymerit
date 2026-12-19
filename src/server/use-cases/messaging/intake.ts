import type { Env } from '../../core/types.js';
import {
  admitDeliveryRateLimit,
  reserveD1Limits,
  type D1RateLimitEntry,
  type DeliveryAdmissionResult,
} from '../../models/rate-limits.js';

const BOT_POLICIES = {
  scoring: { prefix: 'bot', limit: 12, seconds: 60 },
  control: { prefix: 'bot-control', limit: 30, seconds: 60 },
} as const;

export type BotRateLimitKind = keyof typeof BOT_POLICIES;

export function botLimitEntry(kind: BotRateLimitKind, senderId: string): D1RateLimitEntry {
  const policy = BOT_POLICIES[kind];
  return { key: `${policy.prefix}:${senderId}`, limit: policy.limit, seconds: policy.seconds };
}

export async function admitBotUpdateRateLimit(
  env: Pick<Env, 'DB'>,
  updateId: string,
  attempt: number,
  kind: BotRateLimitKind,
  senderId: string,
): Promise<DeliveryAdmissionResult> {
  return admitDeliveryRateLimit(env, {
    updateId,
    attempt,
    ...botLimitEntry(kind, senderId),
  });
}

export async function shouldSendBotRateLimitNotice(
  env: Pick<Env, 'DB'>,
  kind: BotRateLimitKind,
  senderId: string,
  retryAfter: number,
): Promise<boolean> {
  const result = await reserveD1Limits(env, [
    {
      key: `bot-notice:${kind}:${senderId}`,
      limit: 1,
      seconds: Math.max(1, retryAfter),
    },
  ]);
  return result.allowed;
}

export async function notifyLimit(
  env: Env,
  kind: BotRateLimitKind,
  senderId: string,
  retryAfter: number,
  send: () => Promise<unknown>,
) {
  try {
    const notify = await shouldSendBotRateLimitNotice(env, kind, senderId, retryAfter);
    if (notify) {
      await send();
    }
  } catch {
    // The throttle decision is durable even if the notification fails.
  }
}

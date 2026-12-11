import { HttpError } from '../../../shared/errors.js';
import { hash, sameSecret } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { BotStore } from '../../models/bot.js';
import {
  claimDeliveryLease,
  MAX_DELIVERY_ATTEMPTS,
  type DeliveryLease,
} from '../../models/telegram-deliveries.js';
import { telegramAccount } from '../../models/users.js';
import { decideTelegramAuth, inspectTelegramAuth } from '../../use-cases/auth/telegram-approval.js';
import { botText } from '../../use-cases/bot/language.js';
import { createTelegramRuntime } from '../../use-cases/bot/runtime.js';
import {
  telegramUpdate,
  toActionableTelegramUpdate,
  type ActionableTelegramUpdate,
  type ParsedTelegramUpdate,
} from '../../use-cases/bot/schemas.js';
import {
  createXai,
  DEFAULT_XAI_MODEL,
  DEFAULT_XAI_ROUTER_MODEL,
  PostDeliveryError,
} from '../../use-cases/bot/scoring-agent.js';
import { createDirectBotService } from '../../use-cases/bot/service.js';
import { BotExecutionLimitError } from '../../use-cases/bot/state-budget.js';
import { telegramErrorCode, unwrapBotError } from '../../use-cases/bot/telegram-client.js';
import {
  admitBotUpdateRateLimit,
  shouldSendBotRateLimitNotice,
  type BotRateLimitKind,
} from '../middlewares/rate-limit.js';
import { readText } from '../responses.js';

const WEBHOOK_MAX_BYTES = 20_000;
const START_COMMAND = /^\/start(?:@\w+)?(?:\s|$)/;

type TelegramRuntime = ReturnType<typeof createTelegramRuntime>;

interface WebhookConfig {
  botToken: string;
  botUsername?: string | undefined;
  xaiApiKey: string;
  xaiModel: string;
  xaiRouterModel: string;
  publicUrl?: string | undefined;
}

async function hasValidSecret(request: Request, env: Env): Promise<boolean> {
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    return false;
  }
  const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
  const providedHash = await hash(secret);
  const expectedHash = await hash(env.TELEGRAM_WEBHOOK_SECRET);
  return sameSecret(providedHash, expectedHash);
}

async function validateWebhookRequest(
  request: Request,
  env: Env,
): Promise<{ config: WebhookConfig } | { response: Response }> {
  const authorized = await hasValidSecret(request, env);
  if (!authorized) {
    return { response: new Response('Forbidden', { status: 403 }) };
  }
  if (request.method !== 'POST') {
    return { response: new Response('Method not allowed', { status: 405 }) };
  }
  if (!env.TELEGRAM_BOT_TOKEN || !env.XAI_API_KEY) {
    return { response: new Response('Bot is not configured', { status: 503 }) };
  }
  if (Number(request.headers.get('Content-Length') || 0) > WEBHOOK_MAX_BYTES) {
    return { response: new Response('Too large', { status: 413 }) };
  }
  return {
    config: {
      botToken: env.TELEGRAM_BOT_TOKEN,
      botUsername: env.TELEGRAM_BOT_USERNAME,
      xaiApiKey: env.XAI_API_KEY,
      xaiModel: env.XAI_MODEL || DEFAULT_XAI_MODEL,
      xaiRouterModel: env.XAI_ROUTER_MODEL || DEFAULT_XAI_ROUTER_MODEL,
      publicUrl: env.PUBLIC_URL,
    },
  };
}

async function parseWebhookUpdate(
  request: Request,
): Promise<{ update: ParsedTelegramUpdate } | { response: Response }> {
  let rawText: string;
  try {
    rawText = await readText(request, WEBHOOK_MAX_BYTES);
  } catch (error) {
    if (error instanceof HttpError && error.status === 413) {
      return { response: new Response('Too large', { status: 413 }) };
    }
    if (error instanceof HttpError) {
      return { response: new Response('Missing body', { status: error.status }) };
    }
    return { response: new Response('Invalid JSON', { status: 400 }) };
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawText);
  } catch {
    return { response: new Response('Invalid JSON', { status: 400 }) };
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    return { response: new Response('Invalid update', { status: 400 }) };
  }
  const parsed = telegramUpdate.safeParse(decoded);
  if (!parsed.success) {
    return { response: new Response('OK') };
  }
  return { update: parsed.data };
}

function createWebhookRuntime(
  config: WebhookConfig,
  env: Env,
  renew: () => Promise<void>,
  fetcher: typeof fetch,
): TelegramRuntime {
  const ai = createXai({
    key: config.xaiApiKey,
    model: config.xaiModel,
    routerModel: config.xaiRouterModel,
    fetcher,
    beforeRequest: renew,
  });
  return createTelegramRuntime({
    token: config.botToken,
    allowedIds: null,
    services: {
      auth: {
        async inspect(challenge, userId) {
          await renew();
          return inspectTelegramAuth(env, challenge, userId);
        },
        async decide(challenge, userId, decision) {
          await renew();
          return decideTelegramAuth(env, challenge, userId, decision);
        },
      },
      async account(senderId, language) {
        await renew();
        const profile = await telegramAccount(env, senderId, language);
        return createDirectBotService(new BotStore(env, profile.id), profile, renew);
      },
    },
    ai,
    fetcher,
    ...(config.botUsername ? { botUsername: config.botUsername } : {}),
    ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
  });
}

function isTerminalFailure(attempt: number, error: unknown): boolean {
  const cause = unwrapBotError(error);
  const inner = cause instanceof PostDeliveryError ? unwrapBotError(cause.cause) : cause;
  const telegramCode = telegramErrorCode(inner);
  const rateLimited = inner instanceof HttpError && inner.status === 429;
  const budgetExhausted = inner instanceof BotExecutionLimitError;
  return (
    rateLimited ||
    budgetExhausted ||
    attempt >= MAX_DELIVERY_ATTEMPTS ||
    telegramCode === 400 ||
    telegramCode === 403
  );
}

function botLimitKind(actionable: ActionableTelegramUpdate): BotRateLimitKind {
  const text = actionable.update.message?.text;
  return typeof text === 'string' && !START_COMMAND.test(text) ? 'scoring' : 'control';
}

async function respondToUnownedDelivery(lease: DeliveryLease): Promise<Response> {
  // Expired leases may be unclaimed. Acknowledge only a durably settled update.
  const settled = await lease.isSettled();
  return new Response(settled ? 'OK' : 'Please retry', { status: settled ? 200 : 503 });
}

async function handleRateLimitedDelivery(
  env: Env,
  actionable: ActionableTelegramUpdate,
  lease: DeliveryLease,
  runtime: TelegramRuntime,
  kind: BotRateLimitKind,
  retryAfter: number,
): Promise<Response> {
  const released = await lease.release(true);
  if (!released) {
    return respondToUnownedDelivery(lease);
  }
  try {
    const notify = await shouldSendBotRateLimitNotice(env, kind, actionable.senderId, retryAfter);
    if (!notify) {
      return new Response('OK');
    }
    await runtime.api.sendMessage(
      actionable.chatId,
      botText(actionable.languageCode, 'rateLimited'),
    );
  } catch {
    /* The terminal rate-limit status remains recorded even if notice delivery fails. */
  }
  return new Response('OK');
}

async function processDelivery(
  env: Env,
  actionable: ActionableTelegramUpdate,
  lease: DeliveryLease,
  runtime: TelegramRuntime,
): Promise<Response> {
  const kind = botLimitKind(actionable);
  const admission = await admitBotUpdateRateLimit(
    env,
    actionable.update.update_id,
    lease.attempt,
    kind,
    actionable.senderId,
  );
  if (admission.status === 'lease_lost') {
    return respondToUnownedDelivery(lease);
  }
  if (admission.status === 'rate_limited') {
    return handleRateLimitedDelivery(env, actionable, lease, runtime, kind, admission.retryAfter);
  }
  await runtime.handle(actionable.update);
  const completed = await lease.complete();
  return completed ? new Response('OK') : respondToUnownedDelivery(lease);
}

async function handleDeliveryFailure(
  actionable: ActionableTelegramUpdate,
  lease: DeliveryLease,
  runtime: TelegramRuntime,
  error: unknown,
): Promise<Response> {
  const cause = unwrapBotError(error);
  const terminal = isTerminalFailure(lease.attempt, cause);
  const released = await lease.release(terminal);
  console.error('Telegram update processing failed', {
    updateId: actionable.update.update_id,
    attempt: lease.attempt,
    kind: cause instanceof Error ? cause.name : 'Unknown',
  });
  if (!released) {
    return respondToUnownedDelivery(lease);
  }
  if (!terminal) {
    return new Response('Please retry', { status: 503 });
  }
  if (cause instanceof PostDeliveryError || telegramErrorCode(cause) === 403) {
    return new Response('OK');
  }
  try {
    await runtime.api.sendMessage(
      actionable.chatId,
      botText(actionable.languageCode, 'requestFailed'),
    );
  } catch {
    /* The terminal failure remains recorded even if notification delivery fails. */
  }
  return new Response('OK');
}

export async function telegramWebhook(
  request: Request,
  env: Env,
  { fetcher = fetch }: { fetcher?: typeof fetch } = {},
): Promise<Response> {
  const validation = await validateWebhookRequest(request, env);
  if ('response' in validation) {
    return validation.response;
  }
  const parsed = await parseWebhookUpdate(request);
  if ('response' in parsed) {
    return parsed.response;
  }
  const actionable = toActionableTelegramUpdate(parsed.update);
  if (!actionable) {
    return new Response('OK');
  }
  const claim = await claimDeliveryLease(env.DB, actionable.update.update_id);
  if ('response' in claim) {
    return claim.response;
  }
  const runtime = createWebhookRuntime(validation.config, env, () => claim.lease.renew(), fetcher);
  try {
    return await processDelivery(env, actionable, claim.lease, runtime);
  } catch (error) {
    return handleDeliveryFailure(actionable, claim.lease, runtime, error);
  }
}

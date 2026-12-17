import { consumeDiscord } from '../discord.js';
import { consumeWhatsApp } from '../whatsapp.js';
import { statsCommand, statsMessage } from '../../use-cases/stats.js';
import { recordCharge } from '../../models/usage.js';
import { isCurrentGeneration } from '../../models/preview.js';
import { z } from 'zod';
import { timestamp } from '../../core/clock.js';
import { allowPreviewTelegram, queueGeneration } from '../../core/preview.js';
import {
  assertScoringOwner,
  enqueueScoring,
  oldestScoring,
  settleScoring,
  SCORING_LIFETIME,
  type PendingScoring,
} from '../../models/scoring-work.js';
import { findUser } from '../../models/users.js';
import { HttpError } from '../../../shared/errors.js';
import { hash, sameSecret } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { BotStore } from '../../models/bot.js';
import {
  claimDeliveryLease,
  MAX_DELIVERY_ATTEMPTS,
  type DeliveryLease,
} from '../../models/telegram-deliveries.js';
import { acceptBotRegistration, telegramRegistration } from '../../models/users.js';
import { accountCommand, accountReply } from '../../use-cases/bot/account-commands.js';
import { decideTelegramAuth, inspectTelegramAuth } from '../../use-cases/auth/telegram-approval.js';
import { botText } from '../../use-cases/bot/language.js';
import { createTelegramRuntime, type TelegramBotServices } from '../../use-cases/bot/runtime.js';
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
import { prepareTelegramMessage } from '../../use-cases/bot/introduction.js';
import { transcribeTelegramAudio } from '../../use-cases/bot/transcription.js';
import { createDirectBotService } from '../../use-cases/bot/service.js';
import { BotExecutionLimitError } from '../../use-cases/bot/state-budget.js';
import {
  createTelegramApi,
  telegramErrorCode,
  unwrapBotError,
} from '../../use-cases/bot/telegram-client.js';
import {
  admitBotUpdateRateLimit,
  botLimitEntry,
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
  return { config: webhookConfig(env) };
}

function webhookConfig(env: Env): WebhookConfig {
  if (!env.TELEGRAM_BOT_TOKEN || !env.XAI_API_KEY) {
    throw Error('Missing scoring configuration');
  }
  return {
    botToken: env.TELEGRAM_BOT_TOKEN,
    botUsername: env.TELEGRAM_BOT_USERNAME,
    xaiApiKey: env.XAI_API_KEY,
    xaiModel: env.XAI_MODEL || DEFAULT_XAI_MODEL,
    xaiRouterModel: env.XAI_ROUTER_MODEL || DEFAULT_XAI_ROUTER_MODEL,
    publicUrl: env.PUBLIC_URL,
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

function createAuthService(env: Env, renew: () => Promise<void>): TelegramBotServices['auth'] {
  return {
    async account(sender, command, language) {
      await renew();
      return accountReply(env, sender, command, language);
    },
    async inspect(challenge, userId) {
      await renew();
      return inspectTelegramAuth(env, challenge, userId);
    },
    async decide(challenge, userId, decision) {
      await renew();
      return decideTelegramAuth(env, challenge, userId, decision);
    },
  };
}

function createWebhookRuntime(
  config: WebhookConfig,
  env: Env,
  renew: () => Promise<void>,
  fetcher: typeof fetch,
  work?: PendingScoring,
): TelegramRuntime {
  let store: BotStore | undefined;
  async function onResponse(payload: unknown) {
    if (store) {
      await recordCharge(store.usage, payload);
    }
  }
  const ai = createXai({
    onResponse,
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
      registration: {
        controlOnly: !work && Boolean(env.DEPLOY_ENV || env.SCORING_QUEUE),
        async required(sender) {
          if (work) {
            return false;
          }
          const current = await telegramRegistration(env, sender);
          return !current?.accepted;
        },
        async accept(sender, language) {
          await renew();
          await acceptBotRegistration(env, sender, language);
        },
      },
      stats: (sender, command) => statsMessage(env, sender, command),
      auth: createAuthService(env, renew),
      async account(senderId) {
        await renew();
        const current = work
          ? { id: work.user_id, accepted: true }
          : await telegramRegistration(env, senderId);
        if (!current?.accepted) {
          throw Error('Scoring account changed during admission');
        }
        const profile = await findUser(env, current.id);
        if (!profile) {
          throw Error('Scoring account no longer available');
        }
        const bound = new BotStore(env, profile.id);
        store = bound;
        return {
          ...createDirectBotService(bound, profile, renew),
          voiceLanguageSet: Boolean(profile.voice_language),
          transcribe: async (audio) => {
            await renew();
            const review = {
              voiceLanguage: profile.voice_language,
              language: profile.language,
              select: ai.selectTranscript,
              renew,
              onResponse,
            };
            const result = await transcribeTelegramAudio(
              config.xaiApiKey,
              config.botToken,
              audio,
              fetcher,
              review,
            );
            await renew();
            return result;
          },
          prepareTelegram: (request) => prepareTelegramMessage(bound, profile, request, ai, renew),
        };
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
  const message = actionable.update.message;
  if (message?.voice || message?.audio) {
    return 'scoring';
  }
  const text = message?.text;
  return typeof text === 'string' &&
    !START_COMMAND.test(text) &&
    !accountCommand.test(text) &&
    !statsCommand.test(text)
    ? 'scoring'
    : 'control';
}

type DeliveryOutcome = 'settled' | 'retry' | 'busy';

async function unownedDelivery(lease: DeliveryLease): Promise<DeliveryOutcome> {
  // Expired leases may be unclaimed. Acknowledge only a durably settled update.
  const settled = await lease.isSettled();
  return settled ? 'settled' : 'retry';
}

async function notifyRateLimit(
  env: Env,
  actionable: ActionableTelegramUpdate,
  api: TelegramRuntime['api'],
  kind: BotRateLimitKind,
  retryAfter: number,
): Promise<void> {
  try {
    const notify = await shouldSendBotRateLimitNotice(env, kind, actionable.senderId, retryAfter);
    if (notify) {
      await api.sendMessage(actionable.chatId, botText(actionable.languageCode, 'rateLimited'));
    }
  } catch {
    /* The terminal rate-limit status remains recorded even if notice delivery fails. */
  }
}

async function checkDeliveryAdmission(
  env: Env,
  actionable: ActionableTelegramUpdate,
  lease: DeliveryLease,
  runtime: TelegramRuntime,
): Promise<DeliveryOutcome | null> {
  const kind = botLimitKind(actionable);
  const admission = await admitBotUpdateRateLimit(
    env,
    actionable.update.update_id,
    lease.attempt,
    kind,
    actionable.senderId,
  );
  if (admission.status === 'lease_lost') {
    return unownedDelivery(lease);
  }
  if (admission.status === 'rate_limited') {
    const released = await lease.release(true);
    if (!released) {
      return unownedDelivery(lease);
    }
    await notifyRateLimit(env, actionable, runtime.api, kind, admission.retryAfter);
    return 'settled';
  }
  return null;
}

async function handleDeliveryFailure(
  actionable: ActionableTelegramUpdate,
  lease: DeliveryLease,
  runtime: TelegramRuntime,
  error: unknown,
): Promise<DeliveryOutcome> {
  const cause = unwrapBotError(error);
  const terminal = isTerminalFailure(lease.attempt, cause);
  const released = await lease.release(terminal);
  console.error('Telegram update processing failed', {
    updateId: actionable.update.update_id,
    attempt: lease.attempt,
    kind: cause instanceof Error ? cause.name : 'Unknown',
  });
  if (!released) {
    return unownedDelivery(lease);
  }
  if (!terminal) {
    return 'retry';
  }
  if (cause instanceof PostDeliveryError || telegramErrorCode(cause) === 403) {
    return 'settled';
  }
  try {
    await runtime.api.sendMessage(
      actionable.chatId,
      botText(actionable.languageCode, 'requestFailed'),
    );
  } catch {
    /* The terminal failure remains recorded even if notification delivery fails. */
  }
  return 'settled';
}

async function handoffScoring(
  env: Env,
  actionable: ActionableTelegramUpdate,
  config: WebhookConfig,
  fetcher: typeof fetch,
): Promise<boolean> {
  const current = await telegramRegistration(env, actionable.senderId);
  if (!current?.accepted) {
    return false;
  }
  const result = await enqueueScoring(
    env,
    { ...actionable, accountId: current.id },
    botLimitEntry('scoring', actionable.senderId),
  );
  if (result === 'inline') {
    return false;
  }
  if (result) {
    const api = createTelegramApi(config.botToken, { timeoutSeconds: 5, fetcher });
    await notifyRateLimit(env, actionable, api, 'scoring', result.retryAfter);
  }
  return true;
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
  if (!allowPreviewTelegram(env, actionable.senderId)) {
    return new Response('OK');
  }
  if (env.DEPLOY_ENV === 'preview') {
    const current = await isCurrentGeneration(env, queueGeneration(env));
    if (!current) {
      return new Response('Please retry', { status: 503 });
    }
  }
  if (botLimitKind(actionable) === 'scoring' && (env.SCORING_QUEUE || env.DEPLOY_ENV)) {
    const sent = actionable.update.message?.date;
    if (!sent || sent < timestamp() - SCORING_LIFETIME) {
      return new Response('OK');
    }
    try {
      const handled = await handoffScoring(env, actionable, validation.config, fetcher);
      if (handled) {
        return new Response('OK');
      }
    } catch {
      console.error('Scoring handoff failed');
      return new Response('Please retry', { status: 503 });
    }
  }
  const outcome = await executeDelivery(env, actionable, validation.config, fetcher);
  if (outcome === 'settled') {
    return new Response('OK');
  }
  return new Response(outcome === 'busy' ? 'Busy' : 'Please retry', { status: 503 });
}

async function executeDelivery(
  env: Env,
  actionable: ActionableTelegramUpdate,
  config: WebhookConfig,
  fetcher: typeof fetch,
  work?: PendingScoring,
) {
  const claim = await claimDeliveryLease(env.DB, actionable.update.update_id);
  if ('outcome' in claim) {
    return claim.outcome;
  }
  const deadline = AbortSignal.timeout(120000);
  const renew = async () => {
    deadline.throwIfAborted();
    if (work) {
      await assertScoringOwner(env, work);
    }
    await claim.lease.renew();
  };
  const boundedFetch: typeof fetch = async (input, init) => {
    const signal = init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline;
    return fetcher(input, { ...init, signal });
  };
  const runtime = createWebhookRuntime(config, env, renew, boundedFetch, work);
  try {
    // Current queued work is already admitted. Inline controls and older jobs
    // without an intake receipt still reserve quota under their live lease.
    if (!claim.rateAdmitted) {
      const outcome = await checkDeliveryAdmission(env, actionable, claim.lease, runtime);
      if (outcome) {
        return outcome;
      }
    }
    await runtime.handle(actionable.update);
    const completed = await claim.lease.complete();
    return completed ? 'settled' : unownedDelivery(claim.lease);
  } catch (error) {
    return handleDeliveryFailure(actionable, claim.lease, runtime, error);
  }
}

function readQueuedUpdate(payload: string) {
  try {
    return toActionableTelegramUpdate(telegramUpdate.parse(JSON.parse(payload)));
  } catch {
    return null;
  }
}

const envelope = z.object({ id: z.string().regex(/^-?\d+$/), generation: z.string() });

export async function consumeScoring(
  env: Env,
  body: unknown,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const parsed = envelope.safeParse(body);
  if (!parsed.success) {
    console.error('Invalid scoring envelope');
    return true;
  }
  const { id, generation } = parsed.data;
  const current = await isCurrentGeneration(env, generation);
  if (!current) {
    return true;
  }
  const job = await oldestScoring(env, Number(id));
  if (!job) {
    return true;
  }
  if (job.update_id < 0) {
    const completed =
      job.created_at <= timestamp() - SCORING_LIFETIME ||
      (await (job.sender_id.startsWith('dc:') ? consumeDiscord : consumeWhatsApp)(
        env,
        job,
        fetcher,
      ));
    if (!completed) {
      return false;
    }
    const settled = await settleScoring(env, job);
    return settled && job.update_id === Number(id);
  }
  const actionable = readQueuedUpdate(job.payload);
  const valid =
    actionable &&
    actionable.update.update_id === job.update_id &&
    actionable.senderId === job.sender_id &&
    allowPreviewTelegram(env, job.sender_id);
  if (valid && job.created_at > timestamp() - SCORING_LIFETIME) {
    const result = await executeDelivery(env, actionable, webhookConfig(env), fetcher, job);
    if (result !== 'settled') {
      return false;
    }
  } else {
    console.warn('Expired or ineligible scoring work');
  }
  const settled = await settleScoring(env, job);
  // Out-of-order delivery consumed a predecessor. Retain the requested wake-up.
  return settled && job.update_id === Number(id);
}

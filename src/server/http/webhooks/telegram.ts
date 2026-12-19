import { START_AUTH_PATTERN } from '../../use-cases/bot/telegram-auth.js';
import { readQueued } from './queued.js';
import { receiveDelivery, telegramKey } from '../../models/deliveries.js';
import { recordCharge } from '../../models/usage.js';
import { isCurrentGeneration } from '../../models/preview.js';
import { timestamp } from '../../core/clock.js';
import { allowPreviewTelegram, queueGeneration } from '../../core/preview.js';
import {
  enqueueScoring,
  SCORING_LIFETIME,
  type PendingScoring,
} from '../../models/scoring-work.js';
import { findUser } from '../../models/users.js';
import { HttpError } from '../../../shared/errors.js';
import { hash, sameSecret } from '../../core/crypto.js';
import type { Env } from '../../core/types.js';
import { BotStore } from '../../models/bot.js';
import { executeDelivery, type Execution } from '../../use-cases/messaging/execute.js';
import { acceptBotRegistration, messengerRegistration } from '../../models/users.js';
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
  botLimitEntry,
  notifyLimit,
  type BotRateLimitKind,
} from '../../use-cases/messaging/intake.js';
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
  infoUrl?: string | undefined;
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
    infoUrl: env.INFO_URL,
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
  deliveryId: string,
  config: WebhookConfig,
  env: Env,
  { renew, fetcher, bind, delivered }: Execution,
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
    deliveryId,
    delivered,
    allowedIds: null,
    services: {
      registration: {
        controlOnly: !work && Boolean(env.DEPLOY_ENV || env.SCORING_QUEUE),
        async required(sender) {
          if (work) {
            return false;
          }
          const current = await messengerRegistration(env, sender);
          return !current?.accepted;
        },
        async accept(sender, language) {
          await renew();
          await acceptBotRegistration(env, sender, language);
        },
      },
      auth: createAuthService(env, renew),
      async account(senderId) {
        await renew();
        const current = work
          ? { id: work.user_id, accepted: true }
          : await messengerRegistration(env, senderId);
        if (!current?.accepted) {
          throw Error('Scoring account changed during admission');
        }
        const profile = await findUser(env, current.id);
        if (!profile) {
          throw Error('Scoring account no longer available');
        }
        bind(profile.id);
        const bound = new BotStore(env, profile.id, 'telegram', { deliveryId });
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
    ...(config.infoUrl ? { infoUrl: config.infoUrl } : {}),
    ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
  });
}

function classify(error: unknown) {
  const cause = unwrapBotError(error);
  const inner = cause instanceof PostDeliveryError ? unwrapBotError(cause.cause) : cause;
  const telegramCode = telegramErrorCode(inner);
  const rateLimited = inner instanceof HttpError && inner.status === 429;
  const budgetExhausted = inner instanceof BotExecutionLimitError;
  return {
    cause,
    terminal: rateLimited || budgetExhausted || telegramCode === 400 || telegramCode === 403,
    silent: telegramCode === 403,
  };
}

function pastedLogin({ update }: ActionableTelegramUpdate) {
  const { text = '', caption = '' } = update.message ?? {};
  const pasted = /auth_[\w-]{43}/i;
  return pasted.test(caption) || (pasted.test(text) && !START_AUTH_PATTERN.test(text));
}

function botLimitKind(actionable: ActionableTelegramUpdate): BotRateLimitKind {
  const message = actionable.update.message;
  if (pastedLogin(actionable)) {
    return 'control';
  }
  if (message?.voice || message?.audio) {
    return 'scoring';
  }
  const text = message?.text;
  return typeof text === 'string' && !START_COMMAND.test(text) && !accountCommand.test(text)
    ? 'scoring'
    : 'control';
}

async function handoffScoring(
  deliveryId: string,
  env: Env,
  actionable: ActionableTelegramUpdate,
  config: WebhookConfig,
  fetcher: typeof fetch,
): Promise<boolean> {
  const current = await messengerRegistration(env, actionable.senderId);
  if (!current?.accepted) {
    return false;
  }
  const result = await enqueueScoring(
    env,
    { deliveryId, ...actionable, accountId: current.id },
    botLimitEntry('scoring', actionable.senderId),
  );
  if (result === 'inline') {
    return false;
  }
  if (result) {
    const api = createTelegramApi(config.botToken, { timeoutSeconds: 5, fetcher });
    await notifyLimit(env, 'scoring', actionable.senderId, result.retryAfter, () =>
      api.sendMessage(actionable.chatId, botText(actionable.languageCode, 'rateLimited')),
    );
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
  const queue = botLimitKind(actionable) === 'scoring' && (env.SCORING_QUEUE || env.DEPLOY_ENV);
  if (queue) {
    const sent = actionable.update.message?.date;
    if (!sent || sent < timestamp() - SCORING_LIFETIME) {
      return new Response('OK');
    }
  }
  const id = await receiveDelivery(
    env,
    'telegram',
    telegramKey(validation.config.botToken, actionable.update.update_id),
  );
  if (queue) {
    try {
      const handled = await handoffScoring(id, env, actionable, validation.config, fetcher);
      if (handled) {
        return new Response('OK');
      }
    } catch {
      console.error('Scoring handoff failed');
      return new Response('Please retry', { status: 503 });
    }
  }
  const outcome = await executeTelegram(id, env, actionable, validation.config, fetcher);
  if (outcome === 'settled') {
    return new Response('OK');
  }
  return new Response(outcome === 'busy' ? 'Busy' : 'Please retry', { status: 503 });
}

async function executeTelegram(
  id: string,
  env: Env,
  actionable: ActionableTelegramUpdate,
  config: WebhookConfig,
  fetcher: typeof fetch,
  work?: PendingScoring,
) {
  return executeDelivery({
    env,
    channel: 'telegram',
    senderId: actionable.senderId,
    id,
    kind: botLimitKind(actionable),
    work,
    fetcher,
    classify,
    async run(execution) {
      if (pastedLogin(actionable)) {
        const api = createTelegramApi(config.botToken, {
          timeoutSeconds: 5,
          fetcher: execution.fetcher,
        });
        await api.sendMessage(
          actionable.chatId,
          botText(actionable.languageCode, 'authRequestInvalid'),
        );
        return;
      }
      const runtime = createWebhookRuntime(id, config, env, execution, work);
      await runtime.handle(actionable.update);
    },
    async notify(key, send) {
      const api = createTelegramApi(config.botToken, { timeoutSeconds: 5, fetcher: send });
      await api.sendMessage(actionable.chatId, botText(actionable.languageCode, key));
    },
  });
}

export async function consumeTelegram(env: Env, job: PendingScoring, fetcher: typeof fetch) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    return true;
  }
  const update = readQueued(telegramUpdate, job.payload);
  const actionable = update && toActionableTelegramUpdate(update);
  if (
    !actionable ||
    telegramKey(webhookConfig(env).botToken, actionable.update.update_id) !== job.external_key ||
    actionable.senderId !== job.sender_id ||
    !allowPreviewTelegram(env, job.sender_id)
  ) {
    console.warn('Ineligible scoring work');
    return true;
  }
  const outcome = await executeTelegram(
    job.delivery_id,
    env,
    actionable,
    webhookConfig(env),
    fetcher,
    job,
  );
  return outcome === 'settled';
}

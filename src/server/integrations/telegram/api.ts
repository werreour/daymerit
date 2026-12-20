import { Api, Bot, BotError, GrammyError, type ApiClientOptions } from 'grammy/web';
import type { BotFullInfo } from 'grammy/types';

interface TelegramClientConfig {
  timeoutSeconds: number;
  fetcher?: typeof fetch;
}

type GrammyFetch = NonNullable<ApiClientOptions['fetch']>;

function adaptTelegramFetch(fetcher: typeof fetch): GrammyFetch {
  // grammy/out/web.d.ts re-exports node-fetch's typeof fetch (with namespace statics),
  // whereas grammy/web calls fetch(url, init).then((res) => res.json()) via Web Fetch.
  const wrapped = (url: string | URL, init?: RequestInit) =>
    fetcher(typeof url === 'string' || url instanceof URL ? url : String(url), {
      ...init,
      redirect: 'manual',
    });
  return wrapped as unknown as GrammyFetch;
}

function botIdFromToken(token: string): number {
  const match = /^([1-9]\d{0,15}):/.exec(token);
  const id = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(id) ? id : 0;
}

function createTelegramClientOptions(config: TelegramClientConfig): ApiClientOptions {
  return {
    timeoutSeconds: config.timeoutSeconds,
    canUseWebhookReply: () => false,
    sensitiveLogs: false,
    fetch: adaptTelegramFetch(config.fetcher ?? fetch),
  };
}

export function createTelegramApi(token: string, config: TelegramClientConfig): Api {
  return new Api(token, createTelegramClientOptions(config));
}

function createBotInfo(token: string, username?: string): BotFullInfo {
  const clean = username?.replace(/^@/, '').trim();
  return {
    id: botIdFromToken(token),
    is_bot: true,
    first_name: clean || '',
    ...(clean ? { username: clean } : {}),
    can_join_groups: false,
    can_read_all_group_messages: false,
    supports_guest_queries: false,
    supports_inline_queries: false,
    needs_inline_query_location: false,
    can_connect_to_business: false,
    has_main_web_app: false,
    has_topics_enabled: false,
    allows_users_to_create_topics: false,
    has_topic_sidebar: false,
    can_manage_bots: false,
    supports_join_request_queries: false,
  };
}

export function unwrapBotError(error: unknown): unknown {
  return error instanceof BotError ? error.error : error;
}

export function telegramErrorCode(error: unknown): number {
  const cause = unwrapBotError(error);
  return cause instanceof GrammyError ? cause.error_code : 0;
}

export function createTelegramBot(options: {
  token: string;
  botUsername?: string;
  botInfo?: BotFullInfo;
  fetcher?: typeof fetch;
}) {
  return new Bot(options.token, {
    botInfo: options.botInfo ?? createBotInfo(options.token, options.botUsername),
    client: createTelegramClientOptions({
      timeoutSeconds: 35,
      ...(options.fetcher ? { fetcher: options.fetcher } : {}),
    }),
  });
}

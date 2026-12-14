import ipaddr from 'ipaddr.js';
import type { Context, MiddlewareHandler } from 'hono';
import { failCode } from '../../../shared/errors.js';
import type { AppContext } from '../../core/context.js';
import type { Env } from '../../core/types.js';
import {
  admitTelegramDeliveryRateLimit,
  reserveD1Limits,
  type D1RateLimitEntry,
  type TelegramAdmissionResult,
} from '../../models/rate-limits.js';

const NATIVE_KEY_PREFIX = 'daymerit';
const NATIVE_PERIOD_SECONDS = 60;
const FALLBACK_IP_BUCKET = 'missing-ip';
const MAX_IP_HEADER_LENGTH = 100;

type NativeBindingName = 'RL_BURST_20M' | 'RL_BURST_60M' | 'RL_BURST_120M';
type ScopeKind = 'ip' | 'user' | 'mcpUser' | 'shortcutUser';

interface D1WindowSpec {
  prefix: string;
  limit: number;
  seconds: number;
}

interface RoutePolicySpec {
  scope: ScopeKind;
  native?: { binding: NativeBindingName; policyKey: string };
  d1?: readonly D1WindowSpec[];
}

export const ROUTE_POLICIES = {
  visit: { scope: 'ip', native: { binding: 'RL_BURST_20M', policyKey: 'visit' } },
  browserPreAuth: {
    scope: 'ip',
    native: { binding: 'RL_BURST_120M', policyKey: 'browserPreAuth' },
  },
  browserWrite: {
    scope: 'user',
    native: { binding: 'RL_BURST_120M', policyKey: 'browserWrite' },
    d1: [{ prefix: 'browser-write', limit: 120, seconds: 60 }],
  },
  mcpPreAuth: {
    scope: 'ip',
    native: { binding: 'RL_BURST_120M', policyKey: 'mcpPreAuth' },
  },
  mcpUser: {
    scope: 'mcpUser',
    native: { binding: 'RL_BURST_120M', policyKey: 'mcpUser' },
    d1: [{ prefix: 'mcp-user', limit: 120, seconds: 60 }],
  },
  oauthRegister: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'oauthRegister' },
    d1: [{ prefix: 'oauth-register', limit: 20, seconds: 3600 }],
  },
  oauthAuthorize: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'oauthAuthorize' },
  },
  oauthToken: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'oauthToken' },
    d1: [{ prefix: 'oauth-token-ip', limit: 60, seconds: 60 }],
  },
  oauthConsent: {
    scope: 'user',
    native: { binding: 'RL_BURST_20M', policyKey: 'oauthConsent' },
    d1: [{ prefix: 'oauth-consent-user', limit: 20, seconds: 60 }],
  },
  emailToken: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'emailToken' },
    d1: [{ prefix: 'email-token-ip', limit: 60, seconds: 60 }],
  },
  passwordInit: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'passwordInit' },
    d1: [{ prefix: 'salt-ip', limit: 60, seconds: 900 }],
  },
  authLoginBurst: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'authLogin' },
  },
  mailSendBurst: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'mailSend' },
  },
  emailAttachBurst: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'emailAttach' },
  },
  telegramLogin: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'telegramLogin' },
    d1: [{ prefix: 'telegram-login', limit: 20, seconds: 900 }],
  },
  authStatusPoll: {
    scope: 'ip',
    native: { binding: 'RL_BURST_120M', policyKey: 'authStatusPoll' },
  },
  telegramLink: {
    scope: 'user',
    native: { binding: 'RL_BURST_20M', policyKey: 'telegramLink' },
    d1: [{ prefix: 'telegram-link', limit: 5, seconds: 600 }],
  },
  shortcutTokenManage: {
    scope: 'user',
    native: { binding: 'RL_BURST_20M', policyKey: 'shortcutTokenManage' },
    d1: [{ prefix: 'shortcut-token', limit: 10, seconds: 600 }],
  },
  shortcutPreAuth: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'shortcutPreAuth' },
  },
  shortcutUser: {
    scope: 'shortcutUser',
    native: { binding: 'RL_BURST_20M', policyKey: 'shortcutUser' },
  },
} as const satisfies Record<string, RoutePolicySpec>;

const SHORTCUT_USAGE = [
  { prefix: 'shortcut-user-min', limit: 12, seconds: 60 },
  { prefix: 'shortcut-user-hour', limit: 60, seconds: 3600 },
  { prefix: 'shortcut-user-day', limit: 240, seconds: 86_400 },
];
export async function reserveShortcutUsage(env: Env, userId: string) {
  await enforceD1Entries(
    env,
    SHORTCUT_USAGE.map(({ prefix, limit, seconds }) => ({
      key: `${prefix}:${userId}`,
      limit,
      seconds,
    })),
  );
}

export type RoutePolicyName = keyof typeof ROUTE_POLICIES;

const BOT_POLICIES = {
  scoring: { prefix: 'bot', limit: 12, seconds: 60 },
  control: { prefix: 'bot-control', limit: 30, seconds: 60 },
} as const;

export type BotRateLimitKind = keyof typeof BOT_POLICIES;

export function normalizeClientIp(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || trimmed.length > MAX_IP_HEADER_LENGTH) {
    return FALLBACK_IP_BUCKET;
  }
  const valid = ipaddr.IPv4.isValidFourPartDecimal(trimmed) || ipaddr.IPv6.isValid(trimmed);
  if (!valid) {
    return FALLBACK_IP_BUCKET;
  }
  const address = ipaddr.process(trimmed);
  if (address instanceof ipaddr.IPv4) {
    return address.toString();
  }
  const [p0 = 0, p1 = 0, p2 = 0, p3 = 0] = address.parts;
  return `${new ipaddr.IPv6([p0, p1, p2, p3, 0, 0, 0, 0]).toRFC5952String()}/64`;
}

// Trust CF-Connecting-IP exclusively; never read X-Forwarded-For or fail open.
export function clientIpKey(request: Request): string {
  return normalizeClientIp(request.headers.get('CF-Connecting-IP'));
}

function throwRateLimited(retryAfter: number): never {
  failCode('RATE_LIMITED', 429, { 'Retry-After': String(Math.max(1, retryAfter)) });
}

async function enforceNativeBurst(
  env: Env,
  bindingName: NativeBindingName,
  policyKey: string,
  scopeKey: string,
): Promise<void> {
  const binding = env[bindingName] as RateLimit | undefined;
  if (!binding || typeof binding.limit !== 'function') {
    throw new Error(`Missing required rate limit binding: ${bindingName}`);
  }
  const outcome = await binding.limit({ key: `${NATIVE_KEY_PREFIX}:${policyKey}:${scopeKey}` });
  if (!outcome.success) {
    throwRateLimited(NATIVE_PERIOD_SECONDS);
  }
}

async function enforceD1Entries(
  env: Pick<Env, 'DB'>,
  entries: readonly D1RateLimitEntry[],
): Promise<void> {
  const result = await reserveD1Limits(env, entries);
  if (!result.allowed) {
    throwRateLimited(result.retryAfter);
  }
}

function resolveScopeKey(c: Context<AppContext>, scope: ScopeKind): string {
  if (scope === 'ip') {
    return clientIpKey(c.req.raw);
  }
  if (scope === 'user') {
    return c.get('user').id;
  }
  if (scope === 'shortcutUser') {
    return c.get('shortcutPrincipal').user.id;
  }
  return c.get('mcpPrincipal').user_id;
}

export function rateLimitPolicy(name: RoutePolicyName): MiddlewareHandler<AppContext> {
  const policy: RoutePolicySpec = ROUTE_POLICIES[name];
  return async (c, next) => {
    const scopeKey = resolveScopeKey(c, policy.scope);
    if (policy.native) {
      await enforceNativeBurst(c.env, policy.native.binding, policy.native.policyKey, scopeKey);
    }
    if (policy.d1) {
      await enforceD1Entries(
        c.env,
        policy.d1.map((window) => ({
          key: `${window.prefix}:${scopeKey}`,
          limit: window.limit,
          seconds: window.seconds,
        })),
      );
    }
    await next();
  };
}

export async function enforceAuthLoginLimits(
  request: Request,
  env: Pick<Env, 'DB'>,
  email: string,
): Promise<void> {
  const ip = clientIpKey(request);
  await enforceD1Entries(env, [
    { key: `auth-ip:${ip}`, limit: 40, seconds: 900 },
    { key: `auth-pair:${ip}:${email}`, limit: 10, seconds: 900 },
    { key: `auth-email:${email}`, limit: 30, seconds: 900 },
  ]);
}

export async function enforceMailSendLimits(
  request: Request,
  env: Pick<Env, 'DB'>,
  email: string,
  reset = false,
): Promise<void> {
  const ip = clientIpKey(request);
  await enforceD1Entries(env, [
    { key: `mail-ip:${ip}`, limit: 20, seconds: 3600 },
    ...(reset ? [{ key: `reset-cooldown:${email}`, limit: 1, seconds: 180 }] : []),
    { key: `mail-minute:${email}`, limit: 1, seconds: 60 },
    { key: `mail-hour:${email}`, limit: 5, seconds: 3600 },
  ]);
}

export async function enforceEmailAttachLimits(
  request: Request,
  env: Pick<Env, 'DB'>,
  userId: string,
  email: string,
): Promise<void> {
  const ip = clientIpKey(request);
  await enforceD1Entries(env, [
    { key: `email-attach-user:${userId}`, limit: 5, seconds: 3600 },
    { key: `mail-ip:${ip}`, limit: 20, seconds: 3600 },
    { key: `mail-minute:${email}`, limit: 1, seconds: 60 },
    { key: `mail-hour:${email}`, limit: 5, seconds: 3600 },
  ]);
}

export function botLimitEntry(kind: BotRateLimitKind, senderId: string): D1RateLimitEntry {
  const policy = BOT_POLICIES[kind];
  return { key: `${policy.prefix}:${senderId}`, limit: policy.limit, seconds: policy.seconds };
}

export async function admitBotUpdateRateLimit(
  env: Pick<Env, 'DB'>,
  updateId: number,
  attempt: number,
  kind: BotRateLimitKind,
  senderId: string,
): Promise<TelegramAdmissionResult> {
  return admitTelegramDeliveryRateLimit(env, {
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

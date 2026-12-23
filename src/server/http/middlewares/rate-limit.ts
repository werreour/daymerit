import {
  ROUTE_POLICIES,
  SHORTCUT_USAGE,
  ATTACH_PREFIX,
  type NativeBindingName,
  type ScopeKind,
  type RoutePolicySpec,
} from '../../core/rate-policies.js';
import ipaddr from 'ipaddr.js';
import type { Context, MiddlewareHandler } from 'hono';
import { failCode } from '../../../shared/errors.js';
import type { AppContext } from '../../core/context.js';
import type { Env } from '../../core/types.js';
import { reserveD1Limits, type D1RateLimitEntry } from '../../models/rate-limits.js';

const NATIVE_KEY_PREFIX = 'daymerit';
const NATIVE_PERIOD_SECONDS = 60;
const FALLBACK_IP_BUCKET = 'missing-ip';
const MAX_IP_HEADER_LENGTH = 100;

export async function reserveShortcutUsage(env: Env, userId: string, replayScope = userId) {
  await enforceD1Entries(
    env,
    SHORTCUT_USAGE.map(({ prefix, limit, seconds }) => ({
      key: `${prefix}:${replayScope}`,
      limit,
      seconds,
    })),
    userId,
  );
}

export type RoutePolicyName = keyof typeof ROUTE_POLICIES;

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
function clientIpKey(request: Request): string {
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
  owner?: string,
): Promise<void> {
  const result = await reserveD1Limits(env, entries, owner === undefined ? {} : { owner });
  if (!result.allowed) {
    throwRateLimited(result.retryAfter);
  }
}

function resolveScope(c: Context<AppContext>, scope: ScopeKind) {
  if (scope === 'ip') {
    return { key: clientIpKey(c.req.raw), owner: undefined };
  }
  if (scope === 'user') {
    return { key: c.get('replayScope'), owner: c.get('user').id };
  }
  if (scope === 'shortcutUser') {
    const principal = c.get('shortcutPrincipal');
    return { key: principal.replayScope, owner: principal.user.id };
  }
  const principal = c.get('mcpPrincipal');
  return { key: principal.replayScope ?? principal.user_id, owner: principal.user_id };
}

export async function enforceRoutePolicy(c: Context<AppContext>, name: RoutePolicyName) {
  const policy: RoutePolicySpec = ROUTE_POLICIES[name];
  const { key: scopeKey, owner } = resolveScope(c, policy.scope);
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
      owner,
    );
  }
}
export function rateLimitPolicy(name: RoutePolicyName): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    await enforceRoutePolicy(c, name);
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

function mailLimits(request: Request, email: string, reset = false) {
  const ip = clientIpKey(request);
  return [
    { key: `mail-ip:${ip}`, limit: 20, seconds: 3600 },
    ...(reset ? [{ key: `reset-cooldown:${email}`, limit: 1, seconds: 180 }] : []),
    { key: `mail-minute:${email}`, limit: 1, seconds: 60 },
    { key: `mail-hour:${email}`, limit: 5, seconds: 3600 },
  ];
}

export async function enforceMailSendLimits(
  request: Request,
  env: Pick<Env, 'DB'>,
  email: string,
  reset = false,
): Promise<void> {
  await enforceD1Entries(env, mailLimits(request, email, reset));
}

export async function enforceEmailAttachLimits(
  request: Request,
  env: Pick<Env, 'DB'>,
  userId: string,
  email: string,
  replayScope = userId,
): Promise<void> {
  await enforceD1Entries(
    env,
    [
      { key: `${ATTACH_PREFIX}:${replayScope}`, limit: 5, seconds: 3600 },
      ...mailLimits(request, email),
    ],
    userId,
  );
}

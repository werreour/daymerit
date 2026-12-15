import { z } from 'zod';
import assert from 'node:assert/strict';
import { timestamp } from '../src/server/core/clock.js';
import { hash } from '../src/server/core/crypto.js';
import { randomSecret } from '../src/server/core/passwords.js';
import type { Activity, Env, Guide, Profile, User } from '../src/server/core/types.js';
import { BotStore } from '../src/server/models/bot.js';
import { insertApprovedSession } from '../src/server/models/sessions.js';
import { ensureUser, acceptBotRegistration } from '../src/server/models/users.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../src/server/use-cases/auth/telegram-approval.js';
import type { ModelItem } from '../src/server/use-cases/bot/ai-types.js';
import type { TelegramBotServices } from '../src/server/use-cases/bot/runtime.js';
import { createDirectBotService, type BotService } from '../src/server/use-cases/bot/service.js';
import realWorker from '../src/server/worker-handlers.js';
import { deriveClientHash } from '../src/shared/password-kdf.js';
import { createMemoryRateLimits } from './server/rate-limit.js';
import { database } from './database.js';
export { createMemoryRateLimits };

export function mockResend(deliver?: (message: { to: string; text: string }) => void) {
  const resendFetch: typeof fetch = async (input, init) => {
    assert.equal(input, 'https://api.resend.com/emails');
    assert.equal(init?.method, 'POST');
    const message = z
      .object({ to: z.string(), text: z.string() })
      .parse(JSON.parse(z.string().parse(init.body)));
    deliver?.(message);
    return Response.json({ id: crypto.randomUUID() });
  };
  return {
    EMAIL_FROM: 'Daymerit <noreply@example.test>',
    RESEND_API_KEY: 'test-only-resend-key',
    resendFetch,
  };
}

// Test transports describe expected response shapes; assertions verify the protocol behavior.
export interface TestReply extends Profile, Guide {
  agreementId?: string;
  purpose?: string;
  nextCursor: string | null;
  snapshot: number;
  month: string;
  days: { date: string; points: number; count: number }[];
  months: string[];
  partial: boolean;
  scanned: number;
  searchedRange: { from: string | null; to: string | null };
  status: string;
  error: string;
  expiresAt: number;
  botUrl: string;
  challenge: string;
  name: string;
  user: Profile;
  event: Activity;
  events: Activity[];
  deleted: Activity;
  previousDate: string;
  version: number;
  metadata: Record<string, string>;
  createdAt: number;
  turn: {
    id: string;
    state: ModelItem[];
    routing: { language: string };
    thread_id: string;
    reply: string;
    delivered: number;
    memory_saved: number;
  };
  thread: { id: string; language: string; summary: string };
  history: { user_text: string; reply: string }[];
  rubric: Guide & { version: number };
  result: {
    tools: unknown[];
    isError?: boolean;
    content: { text: string }[];
    structuredContent: TestReply;
  };
  threads: { id: string; summary: string }[];
  ok: boolean;
  token: string;
  tokens: { id: string }[];
  connections: { id: string }[];
  client_id: string;
  code_challenge_methods_supported: string[];
  redirect: string;
  access_token: string;
  refresh_token: string;
  scope: string;
  salt: string;
}
export interface TestResponse extends Response {
  json(): Promise<TestReply>;
}
export const worker = {
  async fetch(request: Request, env: Env): Promise<TestResponse> {
    return await realWorker.fetch(request, env);
  },
};
export default worker;
export function fixture() {
  const { DB, sqlite } = database();
  const rateLimits = createMemoryRateLimits();
  const emails: { to: string; text: string }[] = [];
  const env: Env & { TELEGRAM_BOT_USERNAME: string } = {
    DB,
    ...rateLimits.bindings,
    PASSWORD_PEPPER: 'test-only-pepper-never-use-for-real-accounts',
    TELEGRAM_BOT_USERNAME: 'TestBot',
    TELEGRAM_BOT_TOKEN: 'test-token',
    PUBLIC_URL: 'https://ritm.test',
    ASSETS: { fetch: () => new Response('assets') },
    ...mockResend((mail) => emails.push(mail)),
  };
  return {
    env,
    sqlite,
    emails,
    resetRateLimits: () => {
      sqlite.prepare('DELETE FROM request_limits').run();
      rateLimits.reset();
    },
    fetch: async (input: string | URL | Request, init?: RequestInit) =>
      worker.fetch(input instanceof Request ? input : new Request(input, init), env),
  };
}
export interface RequestOptions {
  method?: string;
  data?: unknown;
  cookie?: string | undefined;
  headers?: Record<string, string>;
}
export function cookie(response: Response): string {
  const value = response.headers.get('Set-Cookie')?.split(';')[0];
  if (!value) {
    throw Error('Missing cookie');
  }
  return value;
}
export function tokenFrom(text: string): string {
  const token = text.match(/#email=([\w-]{43})/)?.[1];
  if (!token) {
    throw Error('Missing email link');
  }
  return token;
}
export function sqlRow(value: unknown): Record<string, string | number | null> {
  if (!value || typeof value !== 'object') {
    throw Error('Missing database row');
  }
  return value as Record<string, string | number | null>;
}
export async function testJson(response: Response): Promise<TestReply> {
  const value: unknown = await response.json();
  return value as TestReply;
}

// Emulate the browser transport, deriving proofs before calling the real Worker.
export async function passwordRequest(env: Env, path: string, value: unknown): Promise<unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    !('password' in value) ||
    typeof value.password !== 'string'
  ) {
    return value;
  }
  const data = value as Record<string, unknown>;
  if (!['/api/auth/login', '/api/auth/email/complete'].includes(path)) {
    const { password: _password, ...rest } = data;
    return rest;
  }
  const token = data.token;
  const endpoint =
    typeof token === 'string' ? '/api/auth/email/inspect' : '/api/auth/password-init';
  const response = await worker.fetch(
    new Request(`https://ritm.test${endpoint}`, {
      method: 'POST',
      headers: { Origin: 'https://ritm.test', 'Content-Type': 'application/json' },
      body: JSON.stringify(typeof token === 'string' ? { token } : { email: data.email }),
    }),
    env,
  );
  const result = await response.json();
  const { password: _password, ...rest } = data;
  return {
    ...(result.purpose === 'register' ? { termsAccepted: true } : {}),
    ...rest,
    clientHash: response.ok ? await deriveClientHash(value.password, result.salt) : '0'.repeat(64),
  };
}

// OAuth fixtures use the same grant/token tables as the public consent flow.
export async function issueTestMcpAccess(env: Env, userId: string, origin = 'https://ritm.test') {
  await ensureUser(env, userId);
  const id = crypto.randomUUID();
  const token = `rat_${randomSecret()}`;
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO oauth_clients(id,name,redirect_uris,created_at) VALUES(?,?,?,?)',
    ).bind(id, 'Test assistant', '[]', now),
    env.DB.prepare(
      'INSERT INTO oauth_grants(id,user_id,client_id,scope,resource,created_at) VALUES(?,?,?,?,?,?)',
    ).bind(id, userId, id, 'calendar:read calendar:write', `${origin}/mcp`, now),
    env.DB.prepare(
      "INSERT INTO oauth_tokens(hash,grant_id,kind,expires_at) VALUES(?,?,'access',?)",
    ).bind(await hash(token), id, now + 3600),
  ]);
  return { id, token };
}

export async function issueBrowserSession(
  env: Env,
  userId: string,
  authMethod: 'telegram' | 'email' = 'telegram',
): Promise<string> {
  await ensureUser(env, userId);
  await env.DB.prepare('UPDATE users SET terms_accepted=1 WHERE id=?').bind(userId).run();
  const secret = randomSecret();
  await insertApprovedSession(env, {
    cookieHash: await hash(secret),
    requestHash: await hash(randomSecret()),
    now: timestamp(),
    userId,
    authMethod,
  });
  return `ritm_browser=${secret}`;
}

export async function returningTelegramUser(env: Env, sender: string, language = 'en') {
  const profile = await acceptBotRegistration(env, sender, language);
  const store = new BotStore(env, profile.id);
  await store.introductions.claim('intro-fixture');
  await store.introductions.decide('intro-fixture', 'answer-fixture', 'replace');
  return profile;
}

export async function createTestBotService(
  env: Env,
  telegramId: string,
  language = 'en',
): Promise<{ profile: User; store: BotStore; bot: BotService }> {
  const profile = await acceptBotRegistration(env, telegramId, language);
  const store = new BotStore(env, profile.id);
  return { profile, store, bot: createDirectBotService(store, profile) };
}

export function createTestTelegramServices(env: Env): TelegramBotServices {
  return {
    auth: {
      inspect: (challenge, userId) => inspectTelegramAuth(env, challenge, userId),
      decide: (challenge, userId, decision) => decideTelegramAuth(env, challenge, userId, decision),
    },
    async account(senderId, language) {
      const profile = await acceptBotRegistration(env, senderId, language);
      return createDirectBotService(new BotStore(env, profile.id), profile);
    },
  };
}

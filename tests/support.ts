import { deriveClientHash } from '../src/shared/password-kdf.js';
import type { ModelItem } from '../src/server/bot/ai-types.js';
import type { Activity, Env, Guide, Profile } from '../src/server/types.js';
import realWorker from '../src/server/worker.js';
import { database } from './database.js';
// Test transports describe expected response shapes; assertions verify the protocol behavior.
export interface TestReply extends Profile, Guide {
  nextCursor: number | null;
  snapshot: number;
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
  const emails: { to: string; text: string }[] = [];
  const env: Env & {
    APP_TOKEN: string;
    TELEGRAM_ALLOWED_USER_IDS: string;
    TELEGRAM_BOT_USERNAME: string;
  } = {
    DB,
    APP_TOKEN: 'isolated-test-key-'.repeat(3),
    PASSWORD_PEPPER: 'test-only-pepper-never-use-for-real-accounts',
    TELEGRAM_ALLOWED_USER_IDS: '123',
    TELEGRAM_BOT_USERNAME: 'TestBot',
    PUBLIC_URL: 'https://ritm.test',
    ASSETS: { fetch: () => new Response('assets') },
    EMAIL: {
      async send(mail) {
        emails.push({ to: mail.to, text: mail.text });
        return { messageId: 'test' };
      },
    },
  };
  return {
    env,
    sqlite,
    emails,
    fetch: async (input: string | URL | Request, init?: RequestInit) =>
      worker.fetch(input instanceof Request ? input : new Request(input, init), env),
  };
}
export interface RequestOptions {
  method?: string;
  data?: unknown;
  cookie?: string | undefined;
  admin?: boolean;
  internal?: boolean;
  headers?: Record<string, string>;
}
export function cookie(response: Response): string {
  const value = response.headers.get('Set-Cookie')?.split(';')[0];
  if (!value) throw Error('Missing cookie');
  return value;
}
export function tokenFrom(text: string): string {
  const token = text.match(/#email=([\w-]{43})/)?.[1];
  if (!token) throw Error('Missing email link');
  return token;
}
export function sqlRow(value: unknown): Record<string, string | number | null> {
  if (!value || typeof value !== 'object') throw Error('Missing database row');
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
  )
    return value;
  const data = value as Record<string, unknown>;
  if (!['/api/auth/login', '/api/auth/email/complete'].includes(path)) {
    const { password: _password, ...rest } = data;
    return rest;
  }
  const token = data.token;
  const endpoint =
    typeof token === 'string' ? '/api/auth/email/inspect' : '/api/auth/password-init';
  const response = await worker.fetch(
    new Request('https://ritm.test' + endpoint, {
      method: 'POST',
      headers: { Origin: 'https://ritm.test', 'Content-Type': 'application/json' },
      body: JSON.stringify(typeof token === 'string' ? { token } : { email: data.email }),
    }),
    env,
  );
  const result = await response.json();
  const { password: _password, ...rest } = data;
  return {
    ...rest,
    clientHash: response.ok ? await deriveClientHash(value.password, result.salt) : '0'.repeat(64),
  };
}

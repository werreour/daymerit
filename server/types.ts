export interface EmailBinding {
  send(message: {
    from: import('@cloudflare/workers-types').EmailAddress;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<{ messageId: string }>;
}
export interface Env {
  DB: Pick<D1Database, 'prepare' | 'batch'>;
  ASSETS: { fetch(request: Request): Promise<Response> | Response };
  APP_TOKEN?: string;
  PASSWORD_PEPPER?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ALLOWED_USER_IDS?: string;
  TELEGRAM_BOT_USERNAME?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  LEGACY_OWNER_ID?: string;
  XAI_API_KEY?: string;
  XAI_MODEL?: string;
  XAI_ROUTER_MODEL?: string;
  PUBLIC_URL?: string;
  EMAIL?: EmailBinding;
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  EMAIL_PREVIEW?: string;
}
export interface User {
  id: string;
  language: string;
  created_at: string;
}
export interface EmailAccount {
  user_id: string;
  email: string;
  password_hash: string;
  password_scheme: string;
  salt: string;
  created_at: number;
  verified_at: number | null;
}
export interface Session {
  cookie_hash: string;
  request_hash: string;
  status: string;
  pending_until: number;
  expires_at: number;
  created_at: number;
  approved_at: number;
  metadata: string;
  user_id: string | null;
  telegram_user_id: string | null;
  purpose: string;
  target_user_id: string;
  auth_method: string;
}
export interface Rule {
  id: string;
  title: string;
  unit: string;
  criteria: string;
  points: number | { min: number; max: number };
}
export interface Guide {
  notes: string;
  rules: Rule[];
  version?: number;
  updatedAt?: string;
}
export interface GuideRow {
  user_id: string;
  document: string;
  version: number;
  updated_at: string;
}
export interface Activity {
  id: string;
  date: string;
  time: string;
  title: string;
  points: number;
  context: string;
  description: string;
  version: number;
  user_id: string;
  created_at: string;
  updated_at: string;
}
export interface Profile extends User {
  email: string | null;
  emailVerified: boolean;
  telegram: { id: string } | null;
  whatsapp: { implemented: false; linked: false };
}
export interface RouteContext {
  url: URL;
  json: (body: unknown, status?: number, headers?: HeadersInit) => Response;
  body: (request: Request) => Promise<Record<string, unknown>>;
  fail: (message: string, status?: number) => never;
  tokenAccess?: boolean;
}
export type Dispatch = (
  request: Request,
  env: Env,
  principal?: { userId: string },
) => Promise<Response>;
export interface TelegramUser {
  id: number;
  language_code?: string | undefined;
}
export interface TelegramMessage {
  chat: { id: number; type: string };
  from?: TelegramUser | undefined;
  text?: string | undefined;
  message_id?: number | undefined;
}
export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage | undefined;
  callback_query?:
    | {
        id: string;
        from: TelegramUser;
        message?: TelegramMessage | undefined;
        data?: string | undefined;
      }
    | undefined;
}
export type TelegramCall = (method: string, data?: Record<string, unknown>) => Promise<unknown>;
export interface TurnRow {
  id: string;
  chat_id: string;
  user_id: string;
  user_text: string;
  reply: string | null;
  state: string;
  routing: string | null;
  thread_id: string | null;
  delivered: number;
  memory_saved: number;
}
export interface ThreadRow {
  id: string;
  chat_id: string;
  user_id: string;
  language: string;
  summary: string;
  updated_at: string;
}

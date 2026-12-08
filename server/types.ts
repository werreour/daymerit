import type {
  users,
  events,
  browserSessions,
  accountEmails,
  userRubrics,
  botTurns,
  botThreads,
} from './database-schema.js';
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
  DB: D1Database;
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
export type User = typeof users.$inferSelect;
export type EmailAccount = typeof accountEmails.$inferSelect;
export type Session = typeof browserSessions.$inferSelect;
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
export type GuideRow = typeof userRubrics.$inferSelect;
export type Activity = typeof events.$inferSelect;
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
export type TurnRow = typeof botTurns.$inferSelect;
export type ThreadRow = typeof botThreads.$inferSelect;

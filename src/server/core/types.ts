import type { Queue, DurableObjectNamespace } from '@cloudflare/workers-types';
import type {
  users,
  events,
  browserSessions,
  authRequests,
  accountEmails,
  botTurns,
  botThreads,
} from '../models/orm/schema.js';
export interface Env {
  DEPLOY_ENV?: 'preview' | 'production';
  PREVIEW_GENERATION?: string;
  DISCORD_ADMIN_USER_ID?: string;
  WHATSAPP_ADMIN_PHONE?: string;
  PREVIEW_ALLOWED_EMAIL_DOMAIN?: string;
  MAIL_QUEUE?: Pick<Queue<{ id: string; generation: string }>, 'send'>;
  SCORING_QUEUE?: Pick<Queue<{ id: string; generation: string }>, 'send'>;
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> | Response };
  RL_BURST_20M: RateLimit;
  RL_BURST_60M: RateLimit;
  RL_BURST_120M: RateLimit;
  PASSWORD_PEPPER?: string;
  DISCORD_GATEWAY?: DurableObjectNamespace;
  DISCORD_APPLICATION_ID?: string;
  DISCORD_PUBLIC_KEY?: string;
  DISCORD_BOT_TOKEN?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_BUSINESS_ACCOUNT_ID?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_PHONE_NUMBER?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_USERNAME?: string;
  COLLECT_USAGE?: string;
  // Set only by the dashboard entry point, never from a browser request.
  dashboard?: { owner: string };
  TELEGRAM_ADMIN_USER_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  XAI_API_KEY?: string;
  XAI_MODEL?: string;
  XAI_ROUTER_MODEL?: string;
  PUBLIC_URL?: string;
  INFO_URL?: string;
  resendFetch?: typeof fetch;
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  EMAIL_PREVIEW?: string;
}
export type User = Pick<
  typeof users.$inferSelect,
  'id' | 'language' | 'time_zone' | 'theme' | 'created_at'
> & {
  voice_language?: string | null;
  calendar_format?: import('../../shared/calendar-format.js').CalendarFormat | null;
  target?: import('../../shared/targets.js').TargetSettings;
};
export type EmailAccount = typeof accountEmails.$inferSelect;
export type Session = typeof browserSessions.$inferSelect;
export type AuthRequest = typeof authRequests.$inferSelect;
export type BrowserState = Session | (AuthRequest & { cookie_hash: string });
export type { Guide } from '../../shared/schemas.js';
export type Activity = typeof events.$inferSelect;
export interface Profile extends User {
  target: import('../../shared/targets.js').TargetSettings;
  shortcut: import('../../shared/shortcut-api.js').ShortcutStatus;
  hasMcpConnection: boolean;
  email: string | null;
  emailVerified: boolean;
  telegram: { id: string } | null;
  telegramBotUsername?: string;
  whatsappBotPhone?: string;
  discord?: { implemented: boolean; linked: boolean; botId?: string };
  whatsapp: { implemented: boolean; linked: boolean };
}
export type TurnRow = typeof botTurns.$inferSelect;
export type ThreadRow = typeof botThreads.$inferSelect;

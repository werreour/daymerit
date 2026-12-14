import type { Queue } from '@cloudflare/workers-types';
import type {
  users,
  events,
  browserSessions,
  accountEmails,
  userRubrics,
  botTurns,
  botThreads,
} from '../models/orm/schema.js';
export interface Env {
  DEPLOY_ENV?: 'preview' | 'production';
  PREVIEW_GENERATION?: string;
  PREVIEW_ALLOWED_EMAIL_DOMAIN?: string;
  MAIL_QUEUE?: Pick<Queue<{ id: string; generation: string }>, 'send'>;
  SCORING_QUEUE?: Pick<Queue<{ id: string; generation: string }>, 'send'>;
  DB: D1Database;
  ASSETS: { fetch(request: Request): Promise<Response> | Response };
  RL_BURST_20M: RateLimit;
  RL_BURST_60M: RateLimit;
  RL_BURST_120M: RateLimit;
  PASSWORD_PEPPER?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_USERNAME?: string;
  STATS_ACCOUNT_ID?: string;
  CF_ANALYTICS_API_TOKEN?: string;
  CF_ANALYTICS_ACCOUNT_ID?: string;
  CF_ANALYTICS_WORKER?: string;
  CF_ANALYTICS_DATABASE_ID?: string;
  analyticsFetch?: typeof fetch;
  TELEGRAM_ADMIN_USER_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  XAI_API_KEY?: string;
  XAI_MODEL?: string;
  XAI_ROUTER_MODEL?: string;
  PUBLIC_URL?: string;
  resendFetch?: typeof fetch;
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  EMAIL_PREVIEW?: string;
}
export type User = Omit<typeof users.$inferSelect, 'service' | 'terms_accepted'>;
export type EmailAccount = typeof accountEmails.$inferSelect;
export type Session = typeof browserSessions.$inferSelect;
export type { Rule, Guide } from '../../shared/schemas.js';
export type GuideRow = typeof userRubrics.$inferSelect;
export type Activity = typeof events.$inferSelect;
export interface Profile extends User {
  target: import('../../shared/targets.js').TargetSettings;
  shortcut: import('../../shared/shortcut-api.js').ShortcutStatus;
  hasMcpConnection: boolean;
  email: string | null;
  emailVerified: boolean;
  telegram: { id: string } | null;
  whatsapp: { implemented: false; linked: false };
}
export type TurnRow = typeof botTurns.$inferSelect;
export type ThreadRow = typeof botThreads.$inferSelect;

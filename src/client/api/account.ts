import { discordId } from '../../shared/discord-auth.js';
import { calendarFormatSchema, type CalendarFormat } from '../../shared/calendar-format.js';
import * as z from 'zod';
import {
  deleteAccountResponseSchema,
  type DeleteAccountResponse,
} from '../../shared/account-api.js';
import { timeZoneSchema } from '../../shared/time-zone.js';
import { THEMES, type Theme } from '../../shared/theme.js';
import { requestJson } from './transport.js';
import { pointTargetSchema, type PointTarget } from '../../shared/targets.js';
import { shortcutStatusSchema } from '../../shared/shortcut-api.js';

export const profileSchema = z.object({
  id: z.string(),
  language: z.string(),
  voice_language: z.string().nullish(),
  theme: z.enum(THEMES).nullish(),
  target: pointTargetSchema.extend({ usesDefaultTarget: z.boolean() }).optional(),
  shortcut: shortcutStatusSchema.optional(),
  hasMcpConnection: z.boolean().optional(),
  calendar_format: calendarFormatSchema.nullish(),
  time_zone: timeZoneSchema.nullable().optional(),
  created_at: z.string(),
  email: z.string().nullable(),
  emailVerified: z.boolean(),
  telegram: z.object({ id: z.string() }).nullable(),
  telegramBotUsername: z
    .string()
    .regex(/^[a-zA-Z0-9_]{5,32}$/)
    .optional(),
  whatsappBotPhone: z
    .string()
    .regex(/^\d{7,15}$/)
    .optional(),
  discord: z
    .object({
      implemented: z.boolean(),
      linked: z.boolean(),
      botId: discordId.optional(),
    })
    .optional(),
  whatsapp: z.object({ implemented: z.boolean(), linked: z.boolean() }),
});

const telegramLinkStartSchema = z.object({
  botUrl: z.string(),
  challenge: z.string(),
  expiresAt: z.number(),
});

const telegramLinkStatusSchema = z.object({
  reviewInChat: z.boolean().optional(),
  status: z.string(),
});

export type Profile = z.infer<typeof profileSchema>;

const messengers = ['telegram', 'whatsapp', 'discord'] as const;
export type Messenger = (typeof messengers)[number];

export function isLinked(profile: Profile, channel: Messenger) {
  return channel === 'telegram' ? Boolean(profile.telegram) : Boolean(profile[channel]?.linked);
}

export function hasMultipleSignIns(profile: Profile) {
  return signInMessengers(profile).length + Number(profile.emailVerified) >= 2;
}

export function signInMessengers(profile: Profile) {
  return messengers.filter(
    (channel) =>
      isLinked(profile, channel) &&
      (channel === 'telegram' ? profile.telegramBotUsername : profile[channel]?.implemented),
  );
}

export type TelegramLinkStart = z.infer<typeof telegramLinkStartSchema>;
export type TelegramLinkStatus = z.infer<typeof telegramLinkStatusSchema>;

export function getProfile(options: { signal?: AbortSignal | undefined } = {}): Promise<Profile> {
  return requestJson('/api/profile', {
    schema: profileSchema,
    fallbackError: 'Could not load activities.',
    signal: options.signal,
  });
}

export function updateProfile(params: {
  voiceLanguage?: string | null;
  target?: PointTarget | undefined;
  language?: string | undefined;
  theme?: Theme | undefined;
  timeZone?: string | undefined;
  calendarFormat?: CalendarFormat;
  initializeCalendar?: boolean;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<Profile> {
  const data = {
    ...(params.calendarFormat ? { calendarFormat: params.calendarFormat } : {}),
    ...(params.initializeCalendar ? { initializeCalendar: true } : {}),
    ...(params.voiceLanguage !== undefined ? { voiceLanguage: params.voiceLanguage } : {}),
    ...(params.target !== undefined ? { target: params.target } : {}),
    ...(params.language !== undefined ? { language: params.language } : {}),
    ...(params.theme !== undefined ? { theme: params.theme } : {}),
    ...(params.timeZone !== undefined ? { timeZone: params.timeZone } : {}),
  };
  return requestJson('/api/profile', {
    method: 'PATCH',
    data,
    schema: profileSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function attachAccountEmail(params: {
  email: string;
  language: string;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<unknown> {
  return requestJson('/api/account/email', {
    method: 'POST',
    data: { email: params.email, language: params.language },
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function requestEmailChange(params: {
  approval?: { challenge: string; proof: string };
  email: string;
  language?: string | undefined;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<unknown> {
  return requestJson('/api/account/email/change', {
    headers: params.approval
      ? { 'Daymerit-Approval': params.approval.challenge, 'Daymerit-Code': params.approval.proof }
      : undefined,
    method: 'POST',
    data: {
      email: params.email,
      ...(params.language !== undefined ? { language: params.language } : {}),
    },
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function removeAccountEmail(params: {
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<Profile> {
  return requestJson('/api/account/email', {
    method: 'DELETE',
    schema: profileSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function deleteAccount(params: {
  confirmation: string;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<DeleteAccountResponse> {
  return requestJson('/api/account', {
    method: 'DELETE',
    data: { confirmation: params.confirmation },
    schema: deleteAccountResponseSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function startTelegramLink(params: {
  channel?: Messenger;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<TelegramLinkStart> {
  return requestJson(`/api/account/${params.channel ?? 'telegram'}`, {
    method: 'POST',
    data: {},
    schema: telegramLinkStartSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

// Empty-account adoption legitimately migrates the session to the adopted account;
// the server binds this read to both the authenticated session and the challenge token.
export function getTelegramLinkStatus(params: {
  channel?: Messenger;
  challenge: string;
  signal?: AbortSignal | undefined;
}): Promise<TelegramLinkStatus> {
  return requestJson(
    `/api/account/${params.channel ?? 'telegram'}/status?challenge=${encodeURIComponent(params.challenge)}`,
    {
      schema: telegramLinkStatusSchema,
      signal: params.signal,
    },
  );
}

export function disconnectTelegram(params: {
  channel?: Messenger;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<Profile> {
  return requestJson(`/api/account/${params.channel ?? 'telegram'}`, {
    method: 'DELETE',
    schema: profileSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

import { z } from 'zod';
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
  theme: z.enum(THEMES).nullish(),
  target: pointTargetSchema.extend({ usesDefaultTarget: z.boolean() }).optional(),
  shortcut: shortcutStatusSchema.optional(),
  hasMcpConnection: z.boolean().optional(),
  time_zone: timeZoneSchema.nullable().optional(),
  created_at: z.string(),
  email: z.string().nullable(),
  emailVerified: z.boolean(),
  telegram: z.object({ id: z.string() }).nullable(),
  whatsapp: z.object({ implemented: z.literal(false), linked: z.literal(false) }),
});

export const telegramLinkStartSchema = z.object({
  botUrl: z.string(),
  challenge: z.string(),
  expiresAt: z.number(),
});

export const telegramLinkStatusSchema = z.object({
  status: z.string(),
});

export type Profile = z.infer<typeof profileSchema>;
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
  target?: PointTarget | undefined;
  language?: string | undefined;
  theme?: Theme | undefined;
  timeZone?: string | undefined;
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<Profile> {
  const data = {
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
  email: string;
  language?: string | undefined;
  expectedAccount?: string | undefined;
  signal?: AbortSignal | undefined;
}): Promise<unknown> {
  return requestJson('/api/account/email/change', {
    method: 'POST',
    data: {
      email: params.email,
      ...(params.language !== undefined ? { language: params.language } : {}),
    },
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function removeAccountEmail(
  params: {
    expectedAccount?: string | undefined;
    signal?: AbortSignal | undefined;
  } = {},
): Promise<Profile> {
  return requestJson('/api/account/email', {
    method: 'DELETE',
    schema: profileSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function deleteAccount(params: {
  confirmation: string;
  expectedAccount?: string | undefined;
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
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<TelegramLinkStart> {
  return requestJson('/api/account/telegram', {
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
  challenge: string;
  signal?: AbortSignal | undefined;
}): Promise<TelegramLinkStatus> {
  return requestJson(
    `/api/account/telegram/status?challenge=${encodeURIComponent(params.challenge)}`,
    {
      schema: telegramLinkStatusSchema,
      signal: params.signal,
    },
  );
}

export function disconnectTelegram(params: {
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<Profile> {
  return requestJson('/api/account/telegram', {
    method: 'DELETE',
    schema: profileSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

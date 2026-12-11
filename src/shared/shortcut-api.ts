import { z } from 'zod';
import { timeZoneSchema } from './time-zone.js';

export const SHORTCUT_TOKEN_PREFIX = 'dm_sc_';
export const SHORTCUT_TOKEN_PATTERN = /^dm_sc_[\w-]{43}$/;
export const SHORTCUT_IDEMPOTENCY_PATTERN = /^[\w-]{1,64}$/;
export const SHORTCUT_MESSAGE_PATH = '/shortcuts/message';

export const shortcutStatusSchema = z.object({
  configured: z.boolean(),
  createdAt: z.number().int().nullable(),
  lastUsedAt: z.number().int().nullable(),
});

export const shortcutIssueSchema = shortcutStatusSchema.extend({
  configured: z.literal(true),
  token: z.string().regex(SHORTCUT_TOKEN_PATTERN),
});

export const shortcutMessageRequestSchema = z.strictObject({
  text: z.string().trim().min(1).max(4000),
  timeZone: timeZoneSchema.optional(),
});

export const shortcutMessageResponseSchema = z.object({
  reply: z.string(),
  links: z.array(z.string()),
});

export type ShortcutStatus = z.infer<typeof shortcutStatusSchema>;
export type ShortcutIssued = z.infer<typeof shortcutIssueSchema>;
export type ShortcutMessageRequest = z.infer<typeof shortcutMessageRequestSchema>;
export type ShortcutMessageResponse = z.infer<typeof shortcutMessageResponseSchema>;

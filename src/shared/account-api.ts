import { z } from 'zod';
import deleteConfirmationPhrases from './i18n/account-delete-phrases.json' with { type: 'json' };
import { SUPPORTED_LANGUAGES, normalizeLanguage, type LanguageCode } from './i18n/languages.js';

export const EMAIL_CHALLENGE_PURPOSES = [
  'register',
  'verify',
  'attach',
  'reset',
  'change_email',
] as const;

export type EmailChallengePurpose = (typeof EMAIL_CHALLENGE_PURPOSES)[number];

export const ACCOUNT_DELETE_CONFIRMATION_PHRASES: Readonly<Record<LanguageCode, string>> =
  Object.freeze(deleteConfirmationPhrases);

const normalizedDeletePhrases: ReadonlySet<string> = new Set([
  ...SUPPORTED_LANGUAGES.map((code) =>
    ACCOUNT_DELETE_CONFIRMATION_PHRASES[code].trim().toLowerCase(),
  ),
  // An open tab may still show the previous Portuguese phrase during a release.
  'eliminar a minha conta',
]);

export function accountDeleteConfirmationPhrase(language: unknown = 'en'): string {
  return ACCOUNT_DELETE_CONFIRMATION_PHRASES[normalizeLanguage(language)];
}

export function isValidAccountDeleteConfirmation(value: string): boolean {
  return normalizedDeletePhrases.has(value.trim().toLowerCase());
}

export const emailChangeRequestSchema = z.strictObject({
  email: z.string().max(254),
  language: z.string().max(32).optional(),
});

export const deleteAccountRequestSchema = z.strictObject({
  confirmation: z.string().max(200),
});

export const emailInspectResponseSchema = z.object({
  purpose: z.enum(EMAIL_CHALLENGE_PURPOSES),
  language: z.string(),
  salt: z.string(),
  settingPassword: z.boolean(),
  requiresPassword: z.boolean().optional(),
  email: z.string().optional(),
});

export const deleteAccountResponseSchema = z.object({
  ok: z.literal(true),
});

export type EmailChangeRequest = z.infer<typeof emailChangeRequestSchema>;
export type DeleteAccountRequest = z.infer<typeof deleteAccountRequestSchema>;
export type EmailInspectResponse = z.infer<typeof emailInspectResponseSchema>;
export type DeleteAccountResponse = z.infer<typeof deleteAccountResponseSchema>;

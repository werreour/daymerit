import { validDiscordUrl } from '../../shared/discord-auth.js';
import { validWhatsAppUrl } from '../../shared/whatsapp-auth.js';
import { deriveClientHash } from '../../shared/password-kdf.js';
import type { EmailAuthEndpoint } from '../api/auth.js';
import { getLanguage } from '../i18n/register.js';
import type { AuthMode } from '../stores/session-store.js';

type StrengthModule = typeof import('./password-strength.js');

export const STRENGTH_LABELS = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'] as const;

let cachedStrengthModule: Promise<StrengthModule> | undefined;

export function loadStrengthModule(): Promise<StrengthModule> {
  cachedStrengthModule ??= import('./password-strength.js').catch(() => {
    cachedStrengthModule = undefined;
    throw Error('Could not check password strength. Reload and try again.');
  });
  return cachedStrengthModule;
}

export function headingCopyKey(mode: AuthMode, purpose: string): string {
  switch (mode) {
    case 'waiting':
      return 'Check your email';
    case 'forgot':
      return 'Reset your password';
    case 'register':
      return 'Create your account';
    case 'complete':
      if (purpose === 'reset') {
        return 'Reset your password';
      }
      if (purpose === 'verify') {
        return 'Verify your email';
      }
      if (purpose === 'change_email') {
        return 'Confirm your new email';
      }
      return 'Choose your password';
    case 'login':
      return 'Welcome back';
  }
}

export function submitCopyKey(mode: AuthMode, purpose: string): string {
  switch (mode) {
    case 'register':
      return 'Send verification email';
    case 'forgot':
      return 'Send reset email';
    case 'complete':
      if (purpose === 'verify') {
        return 'Verify your email';
      }
      if (purpose === 'change_email') {
        return 'Confirm new email';
      }
      return 'Save password';
    case 'login':
    case 'waiting':
      return 'Sign in';
  }
}

export function passwordLabelCopyKey(
  mode: AuthMode,
  purpose: string,
  settingPassword: boolean,
): string {
  if (mode === 'complete' && purpose === 'change_email' && settingPassword) {
    return 'New password';
  }
  return 'Password';
}

export function authEndpoint(mode: AuthMode): EmailAuthEndpoint {
  switch (mode) {
    case 'complete':
      return 'email/complete';
    case 'forgot':
      return 'forgot-password';
    case 'register':
      return 'register';
    case 'login':
    case 'waiting':
      return 'login';
  }
}

export async function deriveCompletionHash(params: {
  email: string;
  password: string;
  proofSalt: string;
  settingPassword: boolean;
  pendingEmail: string;
}): Promise<string> {
  const { email, password, proofSalt, settingPassword, pendingEmail } = params;
  if (settingPassword) {
    if (password.length > 256) {
      throw Error('Use at most 256 characters.');
    }
    const { checkPasswordStrength } = await loadStrengthModule();
    if (!checkPasswordStrength(password, [pendingEmail, email]).acceptable) {
      throw Error('Choose a less predictable password or passphrase.');
    }
  }
  return deriveClientHash(password, proofSalt);
}

export function reserveTelegramWindow(): Window | null {
  try {
    const popup = window.open('about:blank', '_blank');
    if (popup) {
      popup.opener = null;
    }
    return popup;
  } catch {
    return null;
  }
}

export function closeTelegramWindow(popup: Window | null) {
  try {
    if (popup && !popup.closed) {
      popup.close();
    }
  } catch {
    /* Ignore browser-blocked or cross-origin popup close errors. */
  }
}

export function handoffTelegramWindow(popup: Window | null, botUrl: URL) {
  try {
    if (popup && !popup.closed) {
      popup.location.replace(botUrl.href);
      return true;
    }
  } catch {
    // The valid browser request and visible reopen link remain usable if app handoff is blocked.
  }
  return false;
}

export function browserContextPayload() {
  return {
    language: getLanguage(),
  };
}

export function parseTelegramUrl(
  rawUrl: string | undefined,
  channel: 'telegram' | 'whatsapp' | 'discord' = 'telegram',
): URL {
  if (channel === 'discord') {
    if (!rawUrl || !validDiscordUrl(rawUrl)) {
      throw Error('Invalid Discord sign-in link');
    }
    return new URL(rawUrl);
  }
  if (channel === 'whatsapp') {
    if (!rawUrl || !validWhatsAppUrl(rawUrl)) {
      throw Error('Invalid WhatsApp sign-in link');
    }
    return new URL(rawUrl);
  }
  const botUrl = new URL(rawUrl || '');
  if (botUrl.protocol !== 'https:' || botUrl.hostname !== 't.me') {
    throw new Error('Invalid Telegram sign-in link');
  }
  return botUrl;
}

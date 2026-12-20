import { catalogs, resources, identityCopy } from './catalogs.js';
import { HttpError } from '../../shared/errors.js';
import { createFixedCatalogTranslator } from '../../shared/i18n/engine.js';
import {
  displayLocale,
  normalizeLanguage,
  localeForLanguage,
  normalizeLanguageOrName,
} from '../../shared/i18n/languages.js';

export type BotMessageKey =
  | 'signInTitle'
  | 'guideLabel'
  | 'settingsLabel'
  | 'siteLabel'
  | 'requestedAtLabel'
  | 'locationLabel'
  | 'ipLabel'
  | 'networkLabel'
  | 'deviceLabel'
  | 'platformLabel'
  | 'browserTimezoneLabel'
  | 'networkTimezoneLabel'
  | 'languageLabel'
  | 'screenLabel'
  | 'unavailable'
  | 'signInWarning'
  | 'approveSignIn'
  | 'declineSignIn'
  | 'signInApproved'
  | 'signInDeclined'
  | 'signInAlreadyApproved'
  | 'signInAlreadyDeclined'
  | 'agreement'
  | 'acceptTerms'
  | 'acceptTermsShort'
  | 'activityHelp'
  | 'requestTimedOut'
  | 'requestFailed'
  | 'rateLimited'
  | 'signInExpired';

type BotLinkMessageKey =
  | 'linkTitle'
  | 'linkConsent'
  | 'linkWarning'
  | 'approveLink'
  | 'linkApproved'
  | 'linkDeclined'
  | 'linkAlreadyApproved'
  | 'linkAlreadyDeclined'
  | 'linkExpired'
  | 'authRequestExpired';

type BotAuthErrorKey =
  | 'telegramAlreadyHasCalendar'
  | 'disconnectMessengerFirst'
  | 'linkAccountChanged'
  | 'requestDifferentTelegramAccount'
  | 'decisionAlreadyFinal'
  | 'authRequestInvalid';

type BotResourceKey = BotMessageKey | BotLinkMessageKey | BotAuthErrorKey | 'scopeReply';

type TelegramAuthPurpose = 'login' | 'link';

interface TelegramAuthCopy {
  title: string;
  warning: string;
  approveButton: string;
  declineButton: string;
  approved: string;
  declined: string;
  alreadyApproved: string;
  alreadyDeclined: string;
  expired: string;
}

const KNOWN_AUTH_ERROR_KEYS: Readonly<Record<string, BotAuthErrorKey | 'authRequestExpired'>> = {
  'Disconnect the account already linked for this messenger first.': 'disconnectMessengerFirst',
  'The account changed. Start linking again.': 'linkAccountChanged',
  'This request belongs to a different Telegram account.': 'requestDifferentTelegramAccount',
  'The decision is already final or this request is unavailable.': 'decisionAlreadyFinal',
  'This sign-in request has expired. Create a new request on the website.': 'authRequestExpired',
  'Invalid linking request.': 'authRequestInvalid',
  'Invalid decision.': 'authRequestInvalid',
  'Invalid Telegram identity.': 'authRequestInvalid',
  'Route not found.': 'authRequestInvalid',
};

const translate = await createFixedCatalogTranslator<BotResourceKey>(resources('bot'));

export const botText = (code: unknown, key: BotMessageKey | BotAuthErrorKey): string =>
  translate(normalizeLanguage(code), key);

export const telegramLinkTitle = (code: unknown): string =>
  translate(normalizeLanguage(code), 'linkTitle');

export function scopeReply(language: string): string {
  return translate(normalizeLanguageOrName(language), 'scopeReply');
}

export const telegramLinkConsent = (language: unknown, email: string): string =>
  translate(normalizeLanguage(language), 'linkConsent', { email });

export function normalizeTelegramAuthPurpose(purpose: unknown): TelegramAuthPurpose {
  return purpose === 'link' ? 'link' : 'login';
}

export function telegramAuthCopy(language: unknown, purpose: string = 'login'): TelegramAuthCopy {
  const code = normalizeLanguage(language);
  if (purpose === 'reauth' || purpose === 'unlink') {
    const approved = identityCopy(code, 'approved');
    const declined = identityCopy(code, 'declined');
    return {
      title: identityCopy(code, purpose),
      warning: translate(code, 'signInWarning'),
      approveButton: identityCopy(code, 'approve'),
      declineButton: translate(code, 'declineSignIn'),
      approved,
      declined,
      alreadyApproved: approved,
      alreadyDeclined: declined,
      expired: translate(code, 'authRequestExpired'),
    };
  }
  const linking = normalizeTelegramAuthPurpose(purpose) === 'link';
  return {
    title: translate(code, linking ? 'linkTitle' : 'signInTitle'),
    warning: translate(code, linking ? 'linkWarning' : 'signInWarning'),
    approveButton: translate(code, linking ? 'approveLink' : 'approveSignIn'),
    declineButton: translate(code, 'declineSignIn'),
    approved: translate(code, linking ? 'linkApproved' : 'signInApproved'),
    declined: translate(code, linking ? 'linkDeclined' : 'signInDeclined'),
    alreadyApproved: translate(code, linking ? 'linkAlreadyApproved' : 'signInAlreadyApproved'),
    alreadyDeclined: translate(code, linking ? 'linkAlreadyDeclined' : 'signInAlreadyDeclined'),
    expired: translate(code, linking ? 'linkExpired' : 'signInExpired'),
  };
}

export function telegramAuthErrorText(error: unknown, language: unknown, purpose?: string): string {
  const code = normalizeLanguage(language);
  const status =
    error instanceof Error && 'status' in error && typeof error.status === 'number'
      ? error.status
      : null;
  if (status === 410) {
    if (purpose === 'link') {
      return translate(code, 'linkExpired');
    }
    if (purpose === 'login') {
      return translate(code, 'signInExpired');
    }
    return translate(code, 'authRequestExpired');
  }
  if (error instanceof HttpError) {
    if (error.applicationCode === 'MESSENGER_CALENDAR_CONFLICT') {
      return translate(code, 'telegramAlreadyHasCalendar');
    }
    const message = error.message.trim();
    if (Object.hasOwn(KNOWN_AUTH_ERROR_KEYS, message)) {
      const key = KNOWN_AUTH_ERROR_KEYS[message];
      if (key) {
        return translate(code, key);
      }
    }
  }
  return translate(code, 'requestFailed');
}

export function recapCount(language: string, value: number, unit: 'points' | 'entries') {
  const code = normalizeLanguageOrName(language);
  const forms = catalogs[code].units[unit];
  // Keep the plural for zero points in Portuguese. pt-BR would select the singular.
  const plural = new Intl.PluralRules(localeForLanguage(code)).select(value);
  const word =
    plural === 'one' ? forms.one : plural === 'few' && 'few' in forms ? forms.few : forms.other;
  const gap = code === 'zh' || code === 'ja' ? '' : ' ';
  const count = code === 'pt' || code === 'en' ? value.toLocaleString(displayLocale(code)) : value;
  return `${count}${gap}${word}`;
}

export function introductionCopy(language: string) {
  return catalogs[normalizeLanguageOrName(language)].introduction;
}

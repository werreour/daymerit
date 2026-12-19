import { normalizeLanguage, SUPPORTED_LANGUAGES, type LanguageCode } from './i18n/languages.js';
import greetings from './i18n/whatsapp-auth.json' with { type: 'json' };

function greeting(language: LanguageCode) {
  const separator = language === 'zh' || language === 'ja' ? '\u3002' : '. ';
  return greetings[language].join(separator);
}

export function whatsappAuthUrl(phone: string, challenge: string, language: unknown) {
  const message = `${greeting(normalizeLanguage(language))}\ndm_auth_${challenge}`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

const encodedPrefixes = new Set(
  SUPPORTED_LANGUAGES.map((language) => encodeURIComponent(`${greeting(language)}\ndm_auth_`)),
);

export function validWhatsAppUrl(link: string) {
  const prefix = link.match(/^https:\/\/wa\.me\/\d{7,15}\?text=(.+)[\w-]{43}$/)?.[1];
  return Boolean(prefix && encodedPrefixes.has(prefix));
}

export function whatsappGreetingLanguage(text: string) {
  return SUPPORTED_LANGUAGES.find((code) => text.startsWith(greeting(code)));
}

export function whatsappChallenge(body: string) {
  // A second, distinct code makes approval ambiguous.
  const codes = new Set<string>();
  for (const match of body.matchAll(/(?<![\w-])dm_auth_([\w-]{43})(?![\w-])/g)) {
    if (match[1]) {
      codes.add(match[1]);
    }
  }
  return codes.size === 1 ? codes.values().next().value : undefined;
}

export function looksLikeWhatsAppAuth(body: string) {
  // Route stale or damaged sign-in messages away from scoring without accepting their codes.
  return (
    body.includes('dm_auth_') ||
    whatsappGreetingLanguage(body) !== undefined ||
    (body.includes('Daymerit') && /\s[\w-]{30,}\s*$/.test(body))
  );
}

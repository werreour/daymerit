import oldGreetings from './i18n/whatsapp-legacy.json' with { type: 'json' };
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

// Only accept links we generate, including previously issued links.
const encodedPrefixes = new Set(['Daymerit%20']);
const greetingPrefixes = new Set<string>();
for (const language of SUPPORTED_LANGUAGES) {
  const current = greeting(language);
  const legacy = greetings[language].join(' 👋 ');
  encodedPrefixes.add(encodeURIComponent(`${current}\ndm_auth_`));
  encodedPrefixes.add(encodeURIComponent(`${current}\n`));
  encodedPrefixes.add(encodeURIComponent(`${legacy}\n`));
  greetingPrefixes.add(normalizeGreeting(current));
  greetingPrefixes.add(normalizeGreeting(legacy));
}

export function validWhatsAppUrl(link: string) {
  const text = link.match(/^https:\/\/wa\.me\/\d{7,15}\?text=(.+)[\w-]{43}$/)?.[1];
  return Boolean(text && encodedPrefixes.has(text));
}

// Keep outstanding links valid when translations change.
for (const parts of oldGreetings) {
  for (const separator of ['. ', ' 👋 ']) {
    const old = parts.join(separator);
    greetingPrefixes.add(normalizeGreeting(old));
    encodedPrefixes.add(encodeURIComponent(`${old}\n`));
    encodedPrefixes.add(encodeURIComponent(`${old}\ndm_auth_`));
  }
}

export function whatsappGreetingLanguage(text: string) {
  return SUPPORTED_LANGUAGES.find((code) => text.startsWith(greeting(code)));
}

// Older WhatsApp Web links sometimes lost the emoji or replaced it with U+FFFD.
function normalizeGreeting(text: string) {
  return text
    .replaceAll('\u2019', "'")
    .replace(/(?:👋|\uFFFD+)\uFE0F?/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Only old, prefilled messages can use an unprefixed challenge.
function legacyChallenge(body: string) {
  const match = body.match(/^(.{1,150}?)\s+([\w-]{43})$/s);
  if (!match?.[1]) {
    return undefined;
  }
  return match[1] === 'Daymerit' || greetingPrefixes.has(normalizeGreeting(match[1]))
    ? match[2]
    : undefined;
}

export function whatsappChallenge(body: string) {
  if (!body.includes('dm_auth_')) {
    return legacyChallenge(body);
  }
  // Reject ambiguous requests and never take part of a longer identifier.
  const codes = new Set<string>();
  for (const match of body.matchAll(/(?<![\w-])dm_auth_([\w-]{43})(?![\w-])/g)) {
    if (match[1]) {
      codes.add(match[1]);
    }
  }
  return codes.size === 1 ? codes.values().next().value : undefined;
}

export function looksLikeWhatsAppAuth(body: string) {
  // Even a truncated verification message should stay out of scoring.
  if (body.includes('dm_auth_') || /^Daymerit\s+[\w-]{30,}$/.test(body)) {
    return true;
  }
  if (!body.includes('Daymerit')) {
    return false;
  }
  const start = normalizeGreeting(body.slice(0, 150));
  return [...greetingPrefixes].some((prefix) => start.startsWith(prefix));
}

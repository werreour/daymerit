import languageEntries from './languages.json' with { type: 'json' };

export const DEFAULT_LANGUAGE = 'en' as const;

// Display order follows worldwide total speakers (native and second-language).
// Source: Ethnologue, summarized at https://www.visualcapitalist.com/ranked-the-worlds-most-spoken-languages-in-2026/
export const SUPPORTED_LANGUAGES = [
  'en',
  'zh',
  'es',
  'fr',
  'pt',
  'ru',
  'de',
  'ja',
  'it',
  'uk',
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number];

const languageMetadata: Readonly<Record<LanguageCode, { name: string; locale: string }>> =
  languageEntries;

export const languages: Readonly<Record<string, readonly [string, string]>> = Object.freeze(
  Object.fromEntries(
    SUPPORTED_LANGUAGES.map((code) => {
      const { name, locale } = languageMetadata[code];
      return [code, [name, locale] as const] as const;
    }),
  ),
);

const supportedSet: ReadonlySet<string> = new Set(SUPPORTED_LANGUAGES);

const languageNames: Readonly<Record<string, LanguageCode>> = {
  english: 'en',
  'british english': 'en',
  'uk english': 'en',
  'english (uk)': 'en',
  'american english': 'en',
  'us english': 'en',
  'english (us)': 'en',
  chinese: 'zh',
  'simplified chinese': 'zh',
  mandarin: 'zh',
  spanish: 'es',
  french: 'fr',
  portuguese: 'pt',
  'brazilian portuguese': 'pt',
  'portuguese (brazil)': 'pt',
  'european portuguese': 'pt',
  russian: 'ru',
  german: 'de',
  japanese: 'ja',
  italian: 'it',
  ukrainian: 'uk',
};

export function isSupportedLanguage(code: unknown): code is LanguageCode {
  return typeof code === 'string' && supportedSet.has(code);
}

export function normalizeLanguage(value: unknown = DEFAULT_LANGUAGE): LanguageCode {
  const raw = typeof value === 'string' ? value.trim() : DEFAULT_LANGUAGE;
  const code = raw.toLowerCase().split(/[-_,;]/)[0] || DEFAULT_LANGUAGE;
  return isSupportedLanguage(code) ? code : DEFAULT_LANGUAGE;
}

export function supportedLanguageOrName(value: unknown): LanguageCode | undefined {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const byName = languageNames[raw];
  if (byName) {
    return byName;
  }
  const code = raw.split(/[-_,;]/)[0];
  return isSupportedLanguage(code) ? code : undefined;
}

export function normalizeLanguageOrName(value: unknown = DEFAULT_LANGUAGE): LanguageCode {
  return supportedLanguageOrName(value) ?? DEFAULT_LANGUAGE;
}

export function localeForLanguage(code: LanguageCode): string {
  return languageMetadata[code].locale;
}

// Account codes and calendar formats stay stable when the regional copy changes.
const regionalTextTags: Partial<Record<LanguageCode, string>> = {
  en: 'en-US',
  pt: 'pt-BR',
};

export function textLanguageTag(language: LanguageCode): string {
  return regionalTextTags[language] ?? language;
}

export function displayLocale(language: LanguageCode): string {
  return regionalTextTags[language] ?? localeForLanguage(language);
}

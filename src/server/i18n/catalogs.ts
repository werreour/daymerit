import de from './locales/de.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };
import it from './locales/it.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' };
import pt from './locales/pt.json' with { type: 'json' };
import ru from './locales/ru.json' with { type: 'json' };
import uk from './locales/uk.json' with { type: 'json' };
import zh from './locales/zh.json' with { type: 'json' };
import type { LanguageCode } from '../../shared/i18n/languages.js';
import { normalizeLanguage } from '../../shared/i18n/languages.js';

export const catalogs = { en, zh, es, fr, pt, ru, de, ja, it, uk } satisfies Record<
  LanguageCode,
  typeof en
>;

export function resources<K extends 'bot' | 'email'>(section: K) {
  return {
    en: en[section],
    zh: zh[section],
    es: es[section],
    fr: fr[section],
    pt: pt[section],
    ru: ru[section],
    de: de[section],
    ja: ja[section],
    it: it[section],
    uk: uk[section],
  };
}

export function identityCopy(language: unknown, key: keyof typeof en.identity) {
  return catalogs[normalizeLanguage(language)].identity[key];
}

export function discordCopy(language: string) {
  return catalogs[normalizeLanguage(language)].discord;
}

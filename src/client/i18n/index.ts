import { signal } from '@preact/signals';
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
import {
  createI18nInstance,
  translateWith,
  type InterpolationValues,
  type TranslationResources,
} from '../../shared/i18n/engine.js';
import {
  DEFAULT_LANGUAGE,
  isSupportedLanguage,
  languages,
  localeForLanguage,
  textLanguageTag,
  type LanguageCode,
} from '../../shared/i18n/languages.js';

import {
  browserLanguagePreferences,
  LANGUAGE_STORAGE_KEY,
  resolveInitialLanguage,
  type LanguagePreferences,
} from '../../browser/i18n/preferences.js';
export type { LanguageStorage } from '../../browser/i18n/preferences.js';

export { languages };

const DOCUMENT_TITLE_KEY = 'Daymerit — activity calendar';

export const catalogs: TranslationResources = { en, zh, es, fr, pt, ru, de, ja, it, uk };

export type DocumentLike = Pick<Document, 'title'> & { documentElement: Pick<HTMLElement, 'lang'> };

export interface ClientI18nEnvironment extends LanguagePreferences {
  document?: DocumentLike | null;
}

export interface SetLanguageOptions {
  persist?: boolean | undefined;
}

function defaultEnvironment(): ClientI18nEnvironment {
  return {
    ...browserLanguagePreferences(),
    document: typeof document === 'undefined' ? null : document,
  };
}

export async function createClientI18n(environment: ClientI18nEnvironment = {}) {
  const initialLanguage = resolveInitialLanguage(environment);
  const instance = await createI18nInstance(catalogs, initialLanguage);
  const currentLanguage = signal<LanguageCode>(initialLanguage);

  const getLanguage = (): LanguageCode => currentLanguage.value;

  const getLocale = (): string => localeForLanguage(currentLanguage.value);

  const t = (key: string, values?: InterpolationValues): string => {
    void currentLanguage.value;
    return translateWith(instance.t, key, values);
  };

  const syncDocumentLanguage = (): void => {
    const targetDocument = environment.document;
    if (!targetDocument) {
      return;
    }
    targetDocument.documentElement.lang = textLanguageTag(currentLanguage.peek());
    targetDocument.title = translateWith(
      instance.getFixedT(currentLanguage.peek()),
      DOCUMENT_TITLE_KEY,
    );
  };

  instance.on('languageChanged', (next: string) => {
    currentLanguage.value = isSupportedLanguage(next) ? next : DEFAULT_LANGUAGE;
    syncDocumentLanguage();
  });

  const setLanguage = (code: string, options: SetLanguageOptions = {}): void => {
    if (!isSupportedLanguage(code)) {
      return;
    }
    if (options.persist !== false) {
      try {
        environment.storage?.setItem(LANGUAGE_STORAGE_KEY, code);
      } catch {
        /* Storage may be blocked; retain the language in memory. */
      }
    }
    void instance.changeLanguage(code).catch(() => undefined);
  };

  const subscribeLanguage = (listener: (code: string) => void): (() => void) => {
    instance.on('languageChanged', listener);
    return () => {
      instance.off('languageChanged', listener);
    };
  };

  syncDocumentLanguage();

  return {
    getLanguage,
    getLocale,
    t,
    setLanguage,
    subscribeLanguage,
    syncDocumentLanguage,
  };
}

export const { getLanguage, getLocale, t, setLanguage, subscribeLanguage, syncDocumentLanguage } =
  await createClientI18n(defaultEnvironment());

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
  normalizeLanguage,
  type LanguageCode,
} from '../../shared/i18n/languages.js';

export { languages };

const STORAGE_KEY = 'ritm-language';
const DOCUMENT_TITLE_KEY = 'Daymerit — activity calendar';

export const catalogs: TranslationResources = { en, zh, es, fr, pt, ru, de, ja, it, uk };

export type LanguageStorage = Pick<Storage, 'getItem' | 'setItem'>;
export type DocumentLike = Pick<Document, 'title'> & { documentElement: Pick<HTMLElement, 'lang'> };

export interface ClientI18nEnvironment {
  storage?: LanguageStorage | null;
  navigatorLanguage?: string | null;
  document?: DocumentLike | null;
  search?: string | null;
}

export interface SetLanguageOptions {
  persist?: boolean | undefined;
}

function readDefaultStorage(): LanguageStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function defaultEnvironment(): ClientI18nEnvironment {
  if (typeof window === 'undefined') {
    return {};
  }
  return {
    storage: readDefaultStorage(),
    navigatorLanguage: typeof navigator !== 'undefined' ? navigator.language : null,
    document: typeof document !== 'undefined' ? document : null,
    search: typeof location !== 'undefined' ? location.search : null,
  };
}

function resolveQueryLanguage(search: string | null | undefined): LanguageCode | null {
  if (!search) {
    return null;
  }
  const value = new URLSearchParams(search).get('lang');
  return value && isSupportedLanguage(value) ? value : null;
}

function resolveInitialLanguage(environment: ClientI18nEnvironment): LanguageCode {
  const preview = resolveQueryLanguage(environment.search);
  if (preview) {
    return preview;
  }
  try {
    const stored = environment.storage?.getItem(STORAGE_KEY);
    if (stored) {
      return isSupportedLanguage(stored) ? stored : DEFAULT_LANGUAGE;
    }
  } catch {
    /* Storage may be blocked; fall back to navigator language or default. */
  }
  if (environment.navigatorLanguage) {
    return normalizeLanguage(environment.navigatorLanguage);
  }
  return DEFAULT_LANGUAGE;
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
    targetDocument.documentElement.lang = currentLanguage.peek();
    targetDocument.title = translateWith(instance.t, DOCUMENT_TITLE_KEY);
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
        environment.storage?.setItem(STORAGE_KEY, code);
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

import {
  DEFAULT_LANGUAGE,
  isSupportedLanguage,
  normalizeLanguage,
  type LanguageCode,
} from '../../shared/i18n/languages.js';

export const LANGUAGE_STORAGE_KEY = 'ritm-language';
export type LanguageStorage = Pick<Storage, 'getItem' | 'setItem'>;
export interface LanguagePreferences {
  storage?: LanguageStorage | null;
  navigatorLanguage?: string | null;
  search?: string | null;
}

export function browserLanguagePreferences(): LanguagePreferences {
  if (typeof window === 'undefined') {
    return {};
  }
  let storage: LanguageStorage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    /* Browser storage is optional. */
  }
  return { storage, navigatorLanguage: navigator.language, search: location.search };
}

export function resolveInitialLanguage(environment: LanguagePreferences): LanguageCode {
  const query = new URLSearchParams(environment.search ?? '').get('lang');
  if (isSupportedLanguage(query)) {
    return query;
  }
  try {
    const stored = environment.storage?.getItem(LANGUAGE_STORAGE_KEY);
    if (stored) {
      return isSupportedLanguage(stored) ? stored : DEFAULT_LANGUAGE;
    }
  } catch {
    /* Storage may be blocked; use the browser language instead. */
  }
  return normalizeLanguage(environment.navigatorLanguage ?? DEFAULT_LANGUAGE);
}

export function clearLangQuery(): void {
  const url = new URL(location.href);
  if (!url.searchParams.has('lang')) {
    return;
  }
  url.searchParams.delete('lang');
  history.replaceState(history.state, '', url);
}

import {
  createFixedCatalogTranslator,
  type InterpolationValues,
} from '../../shared/i18n/engine.js';
import { signal } from '@preact/signals';
import {
  isSupportedLanguage,
  localeForLanguage,
  type LanguageCode,
} from '../../shared/i18n/languages.js';
import {
  browserLanguagePreferences,
  LANGUAGE_STORAGE_KEY,
  resolveInitialLanguage,
} from '../i18n/preferences.js';
import { landingCatalogs, type LandingKey } from './catalogs.js';
export type { LandingKey } from './catalogs.js';

export const currentLanguage = signal<LanguageCode>('en');
// The landing page follows the campaign's regional variants without changing account locales.
export function campaignLanguage(language: LanguageCode) {
  if (language === 'en') {
    return 'en-US';
  }
  return language === 'pt' ? 'pt-BR' : language;
}

export function landingLocale() {
  const language = currentLanguage.value;
  return language === 'pt' || language === 'en'
    ? campaignLanguage(language)
    : localeForLanguage(language);
}

const translate = await createFixedCatalogTranslator(landingCatalogs);
export const text = (key: LandingKey, values?: InterpolationValues): string =>
  translate(currentLanguage.value, key, values);

export function initializeLandingLanguage(): void {
  currentLanguage.value = resolveInitialLanguage(browserLanguagePreferences());
}

export function setLandingLanguage(value: string): void {
  if (!isSupportedLanguage(value)) {
    return;
  }
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, value);
  } catch {
    /* Language selection still works when storage is disabled. */
  }
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  history.replaceState(history.state, '', url);
  currentLanguage.value = value;
}

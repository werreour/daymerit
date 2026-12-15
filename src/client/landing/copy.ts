import {
  createFixedCatalogTranslator,
  type InterpolationValues,
} from '../../shared/i18n/engine.js';
import { signal } from '@preact/signals';
import {
  isSupportedLanguage,
  displayLocale,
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
export function landingLocale() {
  return displayLocale(currentLanguage.value);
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

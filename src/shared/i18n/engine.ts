import { createInstance, type TFunction } from 'i18next';
import { DEFAULT_LANGUAGE, type LanguageCode } from './languages.js';

export type InterpolationValues = Readonly<Record<string, string | number>>;
export type TranslationCatalog<K extends string = string> = Readonly<Record<K, string>>;
export type TranslationResources<K extends string = string> = Readonly<
  Record<LanguageCode, TranslationCatalog<K>>
>;

export async function createI18nInstance<K extends string = string>(
  catalogs: TranslationResources<K>,
  initialLanguage: LanguageCode = DEFAULT_LANGUAGE,
) {
  const instance = createInstance();
  await instance.init({
    resources: Object.fromEntries(
      Object.entries(catalogs).map(([code, translation]) => [code, { translation }]),
    ),
    lng: initialLanguage,
    fallbackLng: DEFAULT_LANGUAGE,
    supportedLngs: Object.keys(catalogs),
    initAsync: false,
    keySeparator: false,
    nsSeparator: false,
    returnNull: false,
    returnEmptyString: false,
    interpolation: { escapeValue: false, prefix: '{', suffix: '}', skipOnVariables: true },
  });
  return instance;
}

// Keep interpolation variables separate from engine options such as lng and defaultValue.
export function translateWith(
  translate: TFunction,
  key: string,
  values?: InterpolationValues,
): string {
  if (!values) {
    return translate(key);
  }
  const count = typeof values.count === 'number' ? values.count : undefined;
  return translate(key, { replace: values, ...(count !== undefined ? { count } : {}) });
}

export async function createFixedCatalogTranslator<K extends string>(
  catalogs: TranslationResources<K>,
) {
  const instance = await createI18nInstance(catalogs);
  // Language is explicit per call; concurrent requests never mutate a shared locale.
  return (language: LanguageCode, key: K, values?: InterpolationValues): string =>
    translateWith(instance.getFixedT(language), key, values);
}

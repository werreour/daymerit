import assert from 'node:assert/strict';
import { test } from 'vitest';
import { landingCatalogs } from '../src/client/landing/catalogs.js';
import { SUPPORTED_LANGUAGES } from '../src/shared/i18n/languages.js';

const placeholders = (value: string) =>
  [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

test('every landing locale covers the complete approved copy and preserves interpolation', () => {
  const keys = Object.keys(landingCatalogs.en);
  for (const language of SUPPORTED_LANGUAGES) {
    const catalog: Readonly<Record<string, string>> = landingCatalogs[language];
    assert.deepEqual(Object.keys(catalog), keys, language);
    for (const [key, expected] of Object.entries(landingCatalogs.en)) {
      const value = catalog[key];
      assert.ok(value, `${language}:${key}`);
      assert.ok(value.trim(), `${language}:${key}`);
      assert.equal(value.split('\n').length, expected.split('\n').length, `${language}:${key}`);
      assert.equal(
        value.match(/\[[^\][]+\]/g)?.length,
        expected.match(/\[[^\][]+\]/g)?.length,
        `${language}:${key}`,
      );
      assert.deepEqual(placeholders(value), placeholders(expected), `${language}:${key}`);
    }
    if (language !== 'en') {
      assert.notEqual(catalog['Hero title'], landingCatalogs.en['Hero title'], language);
    }
  }
});

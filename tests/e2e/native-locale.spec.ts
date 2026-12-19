import { infoHref } from './support/origins.js';
import { test, expect } from '@playwright/test';
import ja from '../../src/client/i18n/locales/ja.json' with { type: 'json' };
import zh from '../../src/client/i18n/locales/zh.json' with { type: 'json' };
import uk from '../../src/client/i18n/locales/uk.json' with { type: 'json' };

for (const [language, locale, catalog, yearWithUnit] of [
  ['ja', 'ja-JP', ja, '2026年'],
  ['zh', 'zh-CN', zh, '2026年'],
  ['uk', 'uk-UA', uk, '2026 р.'],
] as const) {
  test(`${language} uses native month/year order and a complete linked consent sentence`, async ({
    page,
  }, testInfo) => {
    const expectedDate = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date('2026-12-01T00:00:00Z'));
    await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
    await page.goto(`/?month=2026-12&lang=${language}`);
    await expect(page.locator('#pick-month')).toHaveText(expectedDate, { ignoreCase: true });
    await expect(page.locator('#range-year')).toHaveText(yearWithUnit);
    await page.goto(`/month/2026-12/review?lang=${language}`);
    const periodDate =
      testInfo.project.name === 'desktop'
        ? page.locator('#panel-content p').first()
        : page.locator('#side-panel h2').first();
    await expect(periodDate).toHaveText(expectedDate, {
      ignoreCase: true,
    });

    await page.setExtraHTTPHeaders({});
    await page.goto(`/?lang=${language}`);
    await page.locator('#auth-mode').click();
    const consent = page.locator('#registration-agreement-row');
    await expect(consent).toHaveText(
      catalog['I agree to the {terms} and have read the {privacy}.']
        .replace('{terms}', catalog['Terms of use'])
        .replace('{privacy}', catalog['Privacy notice']),
    );
    await expect(consent.locator(`a[href="${infoHref}/terms?theme=system"]`)).toBeVisible();
    await expect(consent.locator(`a[href="${infoHref}/privacy?theme=system"]`)).toBeVisible();
  });
}

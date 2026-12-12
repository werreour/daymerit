import appFrench from '../../src/client/i18n/locales/fr.json' with { type: 'json' };
import { test, expect, type Locator } from '@playwright/test';
import { landingCatalogs } from '../../src/client/landing/catalogs.js';
import { SUPPORTED_LANGUAGES } from '../../src/shared/i18n/languages.js';

async function expectInlineLinkArrow(link: Locator) {
  await link.scrollIntoViewIfNeeded();
  const distance = await link.evaluate((element) => {
    const text = element.firstChild;
    const arrow = element.querySelector('[data-inline-arrow]');
    if (!(text instanceof Text) || !arrow) {
      throw Error('Expected link text followed by an arrow.');
    }
    const range = document.createRange();
    range.setStart(text, text.length - 1);
    range.setEnd(text, text.length);
    const lastCharacter = range.getBoundingClientRect();
    const icon = arrow.getBoundingClientRect();
    return {
      horizontal: icon.left - lastCharacter.right,
      vertical: Math.abs(icon.top + icon.height / 2 - lastCharacter.top - lastCharacter.height / 2),
    };
  });
  expect(distance.horizontal).toBeGreaterThanOrEqual(0);
  expect(distance.horizontal).toBeLessThan(24);
  expect(distance.vertical).toBeLessThan(12);
}

for (const language of SUPPORTED_LANGUAGES) {
  test(`landing copy, title, controls and responsive layout in ${language}`, async ({ page }) => {
    const copy = landingCatalogs[language];
    await page.goto(`/landing?lang=${language}`);
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(copy['Hero title']);
    await expect(page).toHaveTitle(copy['Page title']);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      copy['Page description'],
    );
    await expect(page.getByRole('link', { name: copy['GitHub'], exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.locator('summary').click();
    await expect(page.locator(`button[lang="${language}"]`)).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(page.locator('details')).not.toHaveAttribute('open');
    await page.setViewportSize({ width: 320, height: 740 });
    await expectInlineLinkArrow(
      page.getByRole('link', { name: copy['Read privacy'], exact: true }),
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test('landing language selection survives reload and follows the user into the app', async ({
  page,
}) => {
  await page.goto('/landing?lang=en');
  await page.locator('summary').click();
  await page.locator('button[lang="fr"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page).not.toHaveURL(/lang=/);
  await expect(page.locator('summary')).toBeFocused();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    landingCatalogs.fr['Hero title'],
  );
  await page
    .getByRole('link', { name: landingCatalogs.fr['Start using Daymerit'], exact: true })
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(
    page.getByRole('link', { name: appFrench['About Daymerit'], exact: true }),
  ).toHaveAttribute('href', '/landing');
});

test('language picker remains open on a null focusout and closes after actual keyboard exit', async ({
  page,
}) => {
  await page.goto('/landing?lang=en');
  const picker = page.locator('details');
  await picker.locator('summary').click();
  await picker
    .locator('summary')
    .evaluate((element) =>
      element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null })),
    );
  await expect(picker).toHaveAttribute('open');
  await picker.locator('button').last().focus();
  await page.keyboard.press('Tab');
  await expect(picker).not.toHaveAttribute('open');
});

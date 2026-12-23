import { INFO, infoHref } from './support/origins.js';
import appFrench from '../../src/client/i18n/locales/fr.json' with { type: 'json' };
import { test, expect } from './support/origins.js';
import { landingCatalogs } from '../../src/site/landing/catalogs.js';
import { SUPPORTED_LANGUAGES } from '../../src/shared/i18n/languages.js';

for (const language of SUPPORTED_LANGUAGES) {
  test(`landing copy, title, controls and responsive layout in ${language}`, async ({ page }) => {
    const copy = landingCatalogs[language];
    await page.goto(`${INFO}/?lang=${language}`);
    const tag = language === 'en' ? 'en-US' : language === 'pt' ? 'pt-BR' : language;
    await expect(page.locator('html')).toHaveAttribute('lang', tag);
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
    await page.locator('header summary').click();
    await expect(page.locator(`button[lang="${language}"]`)).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(page.locator('header details')).not.toHaveAttribute('open');
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(
      page.getByRole('link', { name: copy['Read privacy'], exact: true }),
    ).toHaveAttribute('href', '/privacy');
    await page.getByText(copy['Safety question'], { exact: true }).click();
    await expect(page.locator('#faq details[open] a')).toHaveAttribute('href', '/privacy');
    await page.locator('[data-channel="voice"]').click();
    await expect(page.locator('.invocation')).toHaveCount(2);
    await expect(page.locator('[data-award="5"]')).toHaveText(copy['Log five']);
    await page.locator('[data-example="complex"]').click();
    await expect(page.locator('#rule-text')).toHaveValue(copy['Guide sample complex']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test('landing language selection survives reload and follows the user into the app', async ({
  page,
}) => {
  await page.goto(`${INFO}/?lang=en`);
  await page.locator('header summary').click();
  await page.locator('button[lang="fr"]').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page).not.toHaveURL(/lang=/);
  await expect(page.locator('header summary')).toBeFocused();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    landingCatalogs.fr['Hero title'],
  );
  await page
    .getByRole('link', { name: landingCatalogs.fr['Start using Daymerit'], exact: true })
    .click();
  await page.locator('[data-signup=email]').click();
  await expect(page.locator('#registration-agreement')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(
    page.getByRole('link', { name: appFrench['About Daymerit'], exact: true }),
  ).toHaveAttribute('href', `${infoHref}/?lang=fr&theme=system&from=app`);
});

test('language picker remains open on a null focusout and closes after actual keyboard exit', async ({
  page,
}) => {
  await page.goto(`${INFO}/?lang=en`);
  const picker = page.locator('header details');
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

test('editing a translated example keeps its key until the visitor types', async ({ page }) => {
  await page.goto(`${INFO}/?lang=en`);
  const rule = page.locator('#rule-list li').nth(1);
  const field = page.locator('#rule-text');
  await rule.locator('[data-edit]').click();
  await expect(field).toHaveValue(landingCatalogs.en['Guide work']);
  await page.locator('header summary').click();
  await page.locator('button[lang="fr"]').click();
  await expect(field).toHaveValue(landingCatalogs.fr['Guide work']);
  await field.press('Enter');
  await expect(rule).toContainText(landingCatalogs.fr['Guide work']);
  await rule.locator('[data-edit]').click();
  await field.fill('Piano +2');
  await page.locator('header summary').click();
  await page.locator('button[lang="es"]').click();
  await expect(field).toHaveValue('Piano +2');
  await field.press('Enter');
  await expect(rule).toContainText('Piano +2');
});

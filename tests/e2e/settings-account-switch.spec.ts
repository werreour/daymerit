import { test, expect } from '@playwright/test';
import { accountHeader, makeProfile, mockBaseRoutes, heldRequest } from './support/api.js';

for (const saveStatus of [200, 500]) {
  test(`delayed Settings save (${saveStatus}) cannot overwrite a new account`, async ({ page }) => {
    const accounts = {
      a: { id: 'account-a', language: 'de', email: 'a@example.test' },
      b: { id: 'account-b', language: 'en', email: 'b@example.test' },
    };
    let active: keyof typeof accounts = 'a';
    const save = heldRequest(page);

    await mockBaseRoutes(page, () => makeProfile(accounts[active]), {
      seenAccounts: [accounts.b.id],
      onPatchProfile: async (route) => {
        expect(route.request().headers()[accountHeader]).toBe('account-a');
        await save.hold(
          route,
          saveStatus === 200
            ? makeProfile({ ...accounts.a, language: 'fr' })
            : { error: 'Could not save.' },
          saveStatus,
        );
      },
    });
    await page.goto('/?month=2026-12');
    await page.locator('#calendar-language').click();
    await page.locator('#calendar-language-options button[lang="fr"]').click();
    await save.reached;

    active = 'b';
    await page.evaluate(() => {
      location.hash = `#email=${'b'.repeat(43)}`;
    });
    await expect(page.locator('#auth-heading')).toHaveText('Verify your email');
    await page.locator('#auth-password').fill('account-b-password-123');
    await page.getByRole('button', { name: 'Verify your email', exact: true }).click();
    await expect(page.locator('#calendar-screen')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
    await page.locator('#calendar-language').click();

    // New account controls must already be enabled BEFORE the old response resolves.
    await expect(page.locator('#calendar-language-options button[lang="fr"]')).toBeEnabled();
    await expect(page.locator('#calendar-language-error')).toBeHidden();
    await save.release();
    await expect(page.locator('#calendar-language-options button[lang="fr"]')).toBeEnabled();
    await expect(page.locator('#calendar-language-error')).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
    expect(await page.evaluate(() => localStorage.getItem('ritm-language'))).toBe('en');
    await page.locator('#settings-trigger').click();
    await expect(page.locator('#account-email-value')).toContainText('b@example.test');
    await expect(page.locator('#settings-error')).toBeHidden();
  });
}

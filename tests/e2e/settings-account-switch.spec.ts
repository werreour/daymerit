import { test, expect, type Route } from '@playwright/test';
import { ACCOUNT_PRECONDITION_HEADER } from '../../src/shared/config.js';

const accountHeader = ACCOUNT_PRECONDITION_HEADER.toLowerCase();

async function rejectMismatchedAccount(route: Route, expectedId: string): Promise<boolean> {
  const expected = route.request().headers()[accountHeader];
  if (expected !== undefined && expected !== expectedId) {
    await route.fulfill({
      status: 409,
      json: { error: 'Calendar changed. Refresh and try again.' },
    });
    return true;
  }
  return false;
}

for (const saveStatus of [200, 500]) {
  test(`delayed Settings save (${saveStatus}) cannot overwrite a new account`, async ({ page }) => {
    const accounts = {
      a: { id: 'account-a', language: 'de', email: 'a@example.test' },
      b: { id: 'account-b', language: 'en', email: 'b@example.test' },
    };
    let active: keyof typeof accounts = 'a';
    let markSaveStarted!: () => void;
    const saveStarted = new Promise<void>((resolve) => {
      markSaveStarted = resolve;
    });
    let finishSave!: () => void;
    const saveMayFinish = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    let saveAborted = false;
    page.on('requestfailed', (request) => {
      if (request.url().includes('/api/profile') && request.method() === 'PATCH') {
        saveAborted = true;
      }
    });

    await page.route('**/api/profile', async (route) => {
      const rejected = await rejectMismatchedAccount(route, accounts[active].id);
      if (rejected) {
        return;
      }
      if (route.request().method() === 'PATCH') {
        expect(route.request().headers()[accountHeader]).toBe('account-a');
        markSaveStarted();
        await saveMayFinish;
        try {
          await route.fulfill({
            status: saveStatus,
            json:
              saveStatus === 200
                ? {
                    ...accounts[active],
                    language: 'fr',
                    time_zone: 'UTC',
                    created_at: '2026-12-01',
                    emailVerified: true,
                    telegram: null,
                    whatsapp: { implemented: false, linked: false },
                  }
                : { error: 'Could not save.' },
          });
        } catch {
          /* Client already aborted the stale account save on unmount. */
        }
        return;
      }
      await route.fulfill({
        json: {
          ...accounts[active],
          time_zone: 'UTC',
          created_at: '2026-12-01',
          emailVerified: true,
          telegram: null,
          whatsapp: { implemented: false, linked: false },
        },
      });
    });
    await page.route('**/api/calendar**', async (route) => {
      const rejected = await rejectMismatchedAccount(route, accounts[active].id);
      if (rejected) {
        return;
      }
      const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
      await route.fulfill({ json: { month, days: [], months: [], snapshot: 1 } });
    });
    await page.route('**/api/events**', async (route) => {
      const rejected = await rejectMismatchedAccount(route, accounts[active].id);
      if (rejected) {
        return;
      }
      await route.fulfill({ json: { events: [], snapshot: 1, nextCursor: null } });
    });
    await page.route('**/api/rubric', async (route) => {
      const rejected = await rejectMismatchedAccount(route, accounts[active].id);
      if (rejected) {
        return;
      }
      await route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } });
    });
    await page.route('**/api/oauth/connections', async (route) => {
      const rejected = await rejectMismatchedAccount(route, accounts[active].id);
      if (rejected) {
        return;
      }
      await route.fulfill({ json: { connections: [], nextCursor: null } });
    });
    await page.route('**/api/auth/options', (route) =>
      route.fulfill({ json: { telegram: false } }),
    );
    await page.route('**/api/auth/email/inspect', (route) =>
      route.fulfill({
        json: {
          purpose: 'verify',
          settingPassword: false,
          salt: '00112233445566778899aabbccddeeff',
          language: 'en',
        },
      }),
    );
    await page.route('**/api/auth/email/complete', (route) =>
      route.fulfill({ json: { status: 'approved' } }),
    );

    await page.goto('/?month=2026-12');
    await page.locator('#settings-trigger').click();
    await page.locator('#settings-language summary').click();
    await page.locator('#language-options button[lang="fr"]').click();
    await saveStarted;
    await page.locator('#settings-close').click();
    await expect(page.locator('#settings-dialog')).not.toBeVisible();

    active = 'b';
    await page.evaluate(() => {
      location.hash = `#email=${'b'.repeat(43)}`;
    });
    await expect(page.locator('#auth-heading')).toHaveText('Verify your email');
    await page.locator('#auth-password').fill('account-b-password-123');
    await page.getByRole('button', { name: 'Verify your email', exact: true }).click();
    await expect(page.locator('#calendar-screen')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.locator('#settings-trigger').click();
    await expect(page.locator('#account-email-value')).toContainText('b@example.test');
    await page.locator('#settings-language summary').click();

    // New account controls must already be enabled BEFORE the old response resolves.
    await expect(page.locator('#language-options button[lang="fr"]')).toBeEnabled();
    await expect(page.locator('#settings-error')).toBeHidden();
    expect(saveAborted).toBe(true);

    finishSave();
    await expect(page.locator('#language-options button[lang="fr"]')).toBeEnabled();
    await expect(page.locator('#settings-error')).toBeHidden();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#account-email-value')).toContainText('b@example.test');
    expect(await page.evaluate(() => localStorage.getItem('ritm-language'))).toBe('en');
  });
}

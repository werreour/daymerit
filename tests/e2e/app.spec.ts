import { infoHref } from './support/origins.js';
import { deferred } from './support/api.js';
import { SOURCE_URL } from '../../src/shared/config.js';
import { test, expect } from './support/origins.js';
import { completeFirstDayTour, emailLink, signup } from './support/email-auth.js';
import { z } from 'zod';
test('email-first signup, Settings source link, logout and password recovery', async ({
  page,
  request,
}) => {
  const email = await signup(page, request);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(
    page.locator('#settings-dialog').getByRole('link', { name: 'Source code' }),
  ).toHaveAttribute('href', SOURCE_URL);
  await expect(page.getByRole('link', { name: 'About Daymerit', exact: true })).toHaveAttribute(
    'href',
    `${infoHref}/?lang=en&theme=system&from=app`,
  );
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('button', { name: 'Forgot password?', exact: true }).click();
  await page.locator('#auth-email').fill(email);
  // The verification send is still inside its per-address cooldown. Exercise the failure UI too.
  await page.getByRole('button', { name: 'Send reset email', exact: true }).click();
  await expect(page.locator('#connection-message')).toContainText('Too many requests');
});
test('calendar navigation, week chart, event detail, guide Markdown and settings transitions', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/month/2026-12');
  await expect(page.locator('#range')).toHaveText('December');
  const before = await page.locator('#calendar-widget').boundingBox();
  await page.locator('.week-bookmark').nth(0).click();
  await expect(page.locator('.week-chart')).toBeVisible();
  const after = await page.locator('#calendar-widget').boundingBox();
  expect(after?.width).toBe(before?.width);
  expect(after?.x).toBe(before?.x);
  const backVisible = await page.locator('#back').isVisible();
  if (backVisible) {
    await page.locator('#back').click();
  } else {
    await page.goto('/month/2026-12');
  }
  await page.locator('[data-date="2026-12-05"]').click();
  await expect(page.locator('.event-row')).toBeVisible();
  await page.locator('.event-row').click();
  await expect(page.locator('.event-field')).toHaveCount(2);
  await page.goto('/rubric?month=2026-12');
  await expect(page.locator('.rubric-notes h2')).toHaveText('General instruction');
  await page.goto('/?month=2026-12');
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.locator('#range-year')).toHaveText('2027');
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.locator('#connect-channel-mcp').click();
  await expect(page.getByRole('heading', { name: 'Connect your assistant' })).toBeVisible();
  await expect(page.locator('#calendar-screen')).toBeHidden();
  await page.goBack();
  await expect(page.locator('#connections-dialog')).toBeVisible();
});
test('MCP authorization uses signed-in identity and explicit permission consent', async ({
  page,
  request,
}) => {
  await signup(page, request);
  const created = z.object({ client_id: z.string() }).parse(
    await (
      await request.post('/oauth/register', {
        data: {
          client_name: 'Demo assistant',
          redirect_uris: ['https://assistant.example/callback'],
        },
      })
    ).json(),
  );
  const query = new URLSearchParams({
    client_id: created.client_id,
    redirect_uri: 'https://assistant.example/callback',
    response_type: 'code',
    code_challenge: 'a'.repeat(43),
    code_challenge_method: 'S256',
    scope: 'calendar:read',
    state: 'demo-state',
  });
  await page.goto(`/oauth/authorize?${query.toString()}`);
  await expect(page.locator('#oauth-dialog')).toBeVisible();
  await expect(page.locator('#oauth-app-name')).toHaveText('Demo assistant');
  await expect(page.locator('#oauth-return-host')).toContainText('assistant.example');
  await expect(page.locator('#oauth-permissions')).toContainText('Read your calendar');
  await page.route('https://assistant.example/**', (route) =>
    route.fulfill({ body: 'Authorized' }),
  );
  await page.getByRole('button', { name: 'Allow access', exact: true }).click();
  await expect(page).toHaveURL(/assistant\.example\/callback\?.*code=/);
});
for (const lang of ['en', 'ru', 'es', 'pt', 'fr', 'de', 'it', 'uk', 'ja', 'zh']) {
  test(`language layout ${lang}`, async ({ page }, info) => {
    await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
    await page.goto(`/rubric?month=2026-12&lang=${lang}`);
    await expect(page.locator('.rubric-rule')).toHaveCount(2);
    const tag = lang === 'en' ? 'en-US' : lang === 'pt' ? 'pt-BR' : lang;
    await expect(page.locator('html')).toHaveAttribute('lang', tag);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.locator('html')).not.toHaveAttribute('data-booting', '');
    await page.screenshot({
      path: `output/playwright/languages/${info.project.name}-${lang}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.goto(`/?month=2026-12&lang=${lang}`);
    await page.locator('#settings-trigger').click();
    await expect(page.locator('#settings-dialog')).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-booting', '');
    await page.screenshot({
      path: `output/playwright/languages/${info.project.name}-${lang}-settings.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.locator('#settings-dialog').evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await page.screenshot({
      path: `output/playwright/languages/${info.project.name}-${lang}-settings-bottom.png`,
      fullPage: true,
      animations: 'disabled',
    });

    await page.setExtraHTTPHeaders({});
    await page.goto('/');
    await expect(page.locator('html')).not.toHaveAttribute('data-booting', '');
    await page.screenshot({
      path: `output/playwright/languages/${info.project.name}-${lang}-signin.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.locator('#auth-mode').click();
    await page.locator('#registration-agreement').check();
    await page.locator('#auth-email').fill('local-preview@example.test');
    await page.route('**/api/auth/register', (route) =>
      route.fulfill({ json: { status: 'check_email' }, status: 202 }),
    );
    await page.locator('#email-auth-submit').click();
    await expect(page.locator('#email-auth-form')).toBeHidden();
    await expect(page.locator('html')).not.toHaveAttribute('data-booting', '');
    await page.screenshot({
      path: `output/playwright/languages/${info.project.name}-${lang}-check-email.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.route('**/api/auth/email/inspect', (route) =>
      route.fulfill({
        json: { purpose: 'register', language: lang, settingPassword: true, salt: 'aa'.repeat(16) },
      }),
    );
    await page.goto(`/#email=${'v'.repeat(43)}`);
    await expect(page.locator('#auth-password')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.locator('html')).not.toHaveAttribute('data-booting', '');
    await page.screenshot({
      path: `output/playwright/languages/${info.project.name}-${lang}-verify.png`,
      fullPage: true,
      animations: 'disabled',
    });
  });
}

test('password recovery completes and the new password works', async ({ page, request }) => {
  const seeded = await request.post('/__fixtures/recovery', {
    headers: { 'x-preview-fixture': 'recovery' },
  });
  expect(seeded.ok()).toBe(true);
  const demo = await seeded.text();
  await page.goto('/');
  await page.getByRole('button', { name: 'Forgot password?', exact: true }).click();
  await page.locator('#auth-email').fill(demo);
  await page.getByRole('button', { name: 'Send reset email', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await emailLink(request, demo));
  await page.locator('#auth-password').fill('new-browser-password-123');
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/auth/email/complete') && response.status() === 200,
    ),
    page.getByRole('button', { name: 'Save password', exact: true }).click(),
  ]);
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await completeFirstDayTour(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.locator('#auth-email').fill(demo);
  await page.locator('#auth-password').fill('new-browser-password-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#calendar-screen')).toBeVisible();
});

test('Telegram users can use the calendar without email and opt into email linking', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.route('**/api/profile', (route) =>
    route.fulfill({
      json: {
        id: '123',
        language: 'en',
        created_at: '2026-12-08 10:00:00',
        email: null,
        emailVerified: false,
        telegram: { id: '123' },
        whatsapp: { implemented: false, linked: false },
      },
    }),
  );
  await page.goto('/?month=2026-12');
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-messengers').click();
  await expect(page.locator('#telegram-account-state')).toHaveText('Connected');
  await page.locator('#assistant-screen button').first().click();
  await page.locator('#connections-close').click();
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#account-email-value')).toBeHidden();
  await expect(page.locator('#add-email-form')).toBeHidden();
  await page.getByText('Add email', { exact: true }).click();
  await expect(page.locator('#add-email-form')).toBeVisible();
  await page.route('**/api/account/email', (route) =>
    route.fulfill({ json: { status: 'check_email' }, status: 202 }),
  );
  await page.locator('#account-email').fill('optional@example.test');
  await page.locator('#add-email-form button').click();
  await expect(page.locator('#account-email-status')).toHaveText('Check your email');
  await page.locator('#settings-close').click();
  await expect(page.locator('#calendar-screen')).toBeVisible();
});

test('scoring guide Markdown rejects executable links and isolates external navigation', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.route('**/api/rubric', (route) =>
    route.fulfill({
      json: {
        notes:
          '[Safe link](https://example.test/) [Unsafe link](javascript:alert(1)) <script>alert(1)</script>',
        rules: [],
        version: 1,
        updatedAt: '2026-12-08 10:00:00',
      },
    }),
  );
  await page.goto('/rubric?month=2026-12');
  const safe = page.locator('.rubric-notes').getByRole('link', { name: 'Safe link' });
  await expect(safe).toHaveAttribute('target', '_blank');
  await expect(safe).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('.rubric-notes script')).toHaveCount(0);
  await expect(page.locator('.rubric-notes a[href^="javascript:"]')).toHaveCount(0);
});

test('slow profile loads show only the public mark and a stalled font cannot prevent reveal', async ({
  page,
}) => {
  const profile = deferred();
  await page.route('**/api/profile', async (route) => {
    await profile.promise;
    await route.continue();
  });
  await page.addInitScript(() => {
    Object.defineProperty(document.fonts, 'ready', { value: new Promise(() => {}) });
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const html = page.locator('html');
  try {
    await expect
      .poll(() => html.evaluate((el) => getComputedStyle(el, '::after').opacity))
      .toBe('1');
    await expect(html).toHaveAttribute('data-booting', '');
    await expect(page.locator('body')).toHaveCSS('visibility', 'hidden');
  } finally {
    profile.resolve();
  }
  await expect(html).not.toHaveAttribute('data-booting', '', { timeout: 3000 });
  await expect(page.locator('#auth-email')).toBeVisible();
});

import { INFO } from './support/origins.js';
import { z } from 'zod';
import { expect, test } from '@playwright/test';
import { ACCOUNT_PRECONDITION_HEADER, SOURCE_URL } from '../../src/shared/config.js';
import { completeFirstDayTour, emailLink, signup } from './support/email-auth.js';

const accountHeader = ACCOUNT_PRECONDITION_HEADER.toLowerCase();

test('top-bar language submenu persists via PATCH /api/profile, shows error on 500, and Settings omits Language when signed in', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await page.goto('/?month=2026-12');

  await page.locator('#settings-trigger').click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await expect(page.locator('#settings-language')).toHaveCount(0);
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();

  const trigger = page.locator('#calendar-language');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-haspopup', 'true');
  await trigger.click();
  await expect(page.locator('#calendar-language-menu')).toBeVisible();
  await expect(page.locator('#calendar-language-options button[lang="en"]')).toHaveAttribute(
    'tabindex',
    '0',
  );
  await expect(page.locator('#calendar-language-options button[lang="fr"]')).toHaveAttribute(
    'tabindex',
    '-1',
  );

  const patchPromise = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && response.url().endsWith('/api/profile'),
  );
  await page.locator('#calendar-language-options button[lang="fr"]').click();
  const patchResponse = await patchPromise;
  expect(patchResponse.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('#calendar-language-menu')).toBeHidden();

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');

  await page.route('**/api/profile', async (route) => {
    if (route.request().method() === 'PATCH') {
      await route.fulfill({ status: 500, json: { error: 'Could not save.' } });
      return;
    }
    await route.continue();
  });

  await trigger.click();
  await page.locator('#calendar-language-options button[lang="de"]').click();
  await expect(page.locator('#calendar-language-error')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
});

test('GitHub source link is visible in headers across Sign-in, Calendar, Connections, /landing, /terms, and /privacy', async ({
  page,
}) => {
  const routes: ReadonlyArray<{ url: string; selector: string; preview?: boolean }> = [
    { url: '/', selector: '#auth-source-link' },
    { url: '/?month=2026-12', selector: '#calendar-source-link', preview: true },
    { url: '/connections/mcp', selector: '#connect-source-link', preview: true },
    { url: `${INFO}/`, selector: '#landing-source-link' },
    { url: `${INFO}/terms`, selector: `header a[href="${SOURCE_URL}"]` },
    { url: `${INFO}/privacy`, selector: `header a[href="${SOURCE_URL}"]` },
  ];

  for (const entry of routes) {
    await page.setExtraHTTPHeaders(entry.preview ? { 'x-preview-fixture': 'true' } : {});
    await page.goto(entry.url);
    const link = page.locator(entry.selector);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', SOURCE_URL);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('signed-in user can change email with old address approval without password input and hides Telegram on completion screens', async ({
  page,
  request,
}) => {
  await page.route('**/api/auth/options', (route) =>
    route.fulfill({ json: { email: true, telegram: true, whatsapp: false } }),
  );
  const seed = await request.post('/__fixtures/recovery', {
    headers: { 'x-preview-fixture': 'verified' },
  });
  expect(seed.ok()).toBe(true);
  const originalEmail = await seed.text();
  await page.goto('/');
  await page.locator('#auth-email').fill(originalEmail);
  await page.locator('#auth-password').fill('Daymerit-preview-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await completeFirstDayTour(page);
  const nextEmail = `changed-${crypto.randomUUID()}@example.test`;

  await page.locator('#settings-trigger').click();
  await expect(page.locator('#account-email-value')).toHaveText(`${originalEmail} ✓`);

  await page.locator('#linked-email-toggle').click();
  await page.locator('#change-email-settings summary').click();
  await page.locator('#change-account-email').fill(nextEmail);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith('/api/account/email/change') &&
        response.status() === 202,
    ),
    page.locator('#change-email-submit').click(),
  ]);
  await expect(page.locator('#approval-proof')).toBeVisible();
  const outbox = z
    .object({ messages: z.array(z.object({ recipient: z.string(), text: z.string() })) })
    .parse(await (await request.get('/api/auth/email-preview')).json());
  const code = outbox.messages
    .find(
      (item: { recipient: string; text: string }) =>
        item.recipient === originalEmail && item.text.includes(nextEmail),
    )
    ?.text.match(/[a-f0-9]{10}$/)?.[0];
  if (!code) {
    throw Error('Missing approval code');
  }
  await page.locator('#approval-proof').fill('wrong');
  await page.locator('#approval-dialog button[type=submit]').click();
  await expect(page.locator('#approval-dialog [role=alert]')).toHaveText(
    'Incorrect code. Try again.',
  );
  await expect(page.locator('#approval-proof')).toBeFocused();
  await page.route(
    '**/api/account/email/change',
    (route) =>
      route.fulfill({
        status: 429,
        headers: { 'Retry-After': '30' },
        json: { code: 'RATE_LIMITED', error: 'Throttled' },
      }),
    { times: 1 },
  );
  await page.locator('#approval-proof').fill(code);
  await page.locator('#approval-dialog button[type=submit]').click();
  await expect(page.locator('#approval-dialog [role=alert]')).toContainText('Try again at');
  await expect(page.locator('#approval-proof')).toHaveValue(code);
  await page.locator('#approval-dialog button[type=submit]').click();
  await expect(page.locator('#account-email-status')).toHaveText('Check your new inbox');

  const changeUrl = await emailLink(request, nextEmail);
  await page.goto(changeUrl);
  await expect(page.locator('#auth-heading')).toHaveText('Confirm your new email');
  await expect(page.locator('#auth-target-email')).toContainText(nextEmail);
  await expect(page.locator('#auth-password')).toBeHidden();
  await expect(page.locator('#auth-password-label')).toBeHidden();
  await expect(page.locator('#auth-divider')).toBeHidden();
  await expect(page.locator('#telegram-start')).toBeHidden();
  await expect(page.locator('#telegram-login')).toBeHidden();

  const [completeResponse] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/auth/email/complete') && response.status() === 200,
    ),
    page.getByRole('button', { name: 'Confirm new email', exact: true }).click(),
  ]);
  const completeBody = completeResponse.request().postDataJSON() as Record<string, unknown>;
  expect(completeBody.clientHash).toBeUndefined();

  await expect(page.locator('#calendar-screen')).toBeVisible();
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#account-email-value')).toHaveText(`${nextEmail} ✓`);
});

test('remove email is guarded without Telegram and succeeds when Telegram is linked', async ({
  page,
  request,
}) => {
  // Part 1: Without Telegram linked, Remove email stays disabled with explanatory copy.
  await signup(page, request);
  await page.locator('#settings-trigger').click();
  await page.locator('#linked-email-toggle').click();
  await expect(page.locator('#remove-account-email')).toBeVisible();
  await expect(page.locator('#remove-account-email')).toBeDisabled();
  await expect(page.locator('#remove-email-guard-note')).toHaveText(
    'Connect a messenger first so you can still sign in without your email.',
  );

  // Part 2: With Telegram linked, Remove email confirms and updates account state cleanly (including unverified email).
  let profile = {
    id: 'acct-tg-email',
    language: 'en',
    time_zone: 'UTC',
    created_at: '2026-12-01',
    email: 'typo@example.test' as string | null,
    emailVerified: false,
    telegram: { id: 'tg-555' },
    telegramBotUsername: 'TestBot',
    whatsapp: { implemented: false as const, linked: false as const },
  };
  let deleteCalls = 0;

  await page.route('**/api/profile', (route) => route.fulfill({ json: profile }));
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({ json: { month: '2026-12', days: [], months: ['2026-12'], snapshot: 1 } }),
  );
  await page.route('**/api/events**', (route) =>
    route.fulfill({ json: { events: [], snapshot: 1, nextCursor: null } }),
  );
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/oauth/connections', (route) =>
    route.fulfill({ json: { connections: [], nextCursor: null } }),
  );
  await page.route('**/api/account/email', async (route) => {
    if (route.request().method() === 'DELETE') {
      deleteCalls += 1;
      expect(route.request().headers()[accountHeader]).toBe('acct-tg-email');
      profile = { ...profile, email: null, emailVerified: false };
      await route.fulfill({ status: 200, json: profile });
      return;
    }
    await route.continue();
  });

  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#account-email-value')).toHaveText('typo@example.test');
  await expect(page.locator('#change-email-settings')).toHaveCount(0);
  await expect(page.locator('#remove-account-email')).toBeEnabled();
  await expect(page.locator('#remove-email-guard-note')).toHaveCount(0);

  await page.locator('#remove-account-email').click();
  await expect(page.locator('#remove-email-confirm-box')).toBeVisible();
  await page.locator('#confirm-remove-email').click();

  expect(deleteCalls).toBe(1);
  await expect(page.locator('#account-email-value')).toBeHidden();
  await expect(page.locator('#email-link-settings')).toBeVisible();
  await page.locator('#settings-connections-link').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await page.locator('#connect-channel-messengers').click();
  await expect(page.locator('#assistant-screen')).toBeVisible();
  await expect(page.locator('#link-telegram')).toBeDisabled();
});

test('delete account requires confirmation phrase, purges account, and prevents old sign-in', async ({
  page,
  request,
}) => {
  const email = await signup(page, request);

  await page.locator('#settings-trigger').click();
  await page.locator('#delete-account-toggle').click();
  await expect(page.locator('#delete-account-phrase')).toHaveText('delete my account');

  const submit = page.locator('#delete-account-submit');
  const input = page.locator('#delete-account-confirmation');
  await expect(submit).toBeDisabled();

  await input.fill('delete');
  await expect(submit).toBeDisabled();

  await input.fill('delete my account');
  await expect(submit).toBeEnabled();

  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' &&
        response.url().endsWith('/api/account') &&
        response.status() === 200,
    ),
    submit.click(),
  ]);

  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('#calendar-screen')).toBeHidden();

  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill('browser-test-password-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#connection-message')).toHaveText('Email or password is incorrect.');
});

test('email change and remove confirmation stay mutually exclusive and preserve focus', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) =>
    route.fulfill({
      json: {
        id: 'acct-both',
        language: 'en',
        time_zone: 'UTC',
        created_at: '2026-12-01',
        email: 'both@example.test',
        emailVerified: true,
        telegram: { id: 'tg-900' },
        telegramBotUsername: 'TestBot',
        whatsapp: { implemented: false, linked: false },
      },
    }),
  );
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({ json: { month: '2026-12', days: [], months: ['2026-12'], snapshot: 1 } }),
  );
  await page.route('**/api/events**', (route) =>
    route.fulfill({ json: { events: [], snapshot: 1, nextCursor: null } }),
  );
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/oauth/connections', (route) =>
    route.fulfill({ json: { connections: [], nextCursor: null } }),
  );

  await page.goto('/?month=2026-12');
  await page.locator('#settings-trigger').click();

  // Opening Remove email collapses Change email and focuses Cancel.
  await page.locator('#linked-email-toggle').click();
  await page.locator('#change-email-settings summary').click();
  await expect(page.locator('#change-email-form')).toBeVisible();
  await page.locator('#remove-account-email').click();
  await expect(page.locator('#change-email-form')).toBeHidden();
  await expect(page.locator('#remove-email-confirm-box')).toBeVisible();
  await expect(page.locator('#cancel-remove-email')).toBeFocused();

  // Opening Change email dismisses the Remove email confirmation box.
  await page.locator('#change-email-settings summary').click();
  await expect(page.locator('#remove-email-confirm-box')).toBeHidden();
  await expect(page.locator('#change-email-form')).toBeVisible();

  // Canceling Remove email restores focus to #remove-account-email.
  await page.locator('#remove-account-email').click();
  await expect(page.locator('#cancel-remove-email')).toBeFocused();
  await page.locator('#cancel-remove-email').click();
  await expect(page.locator('#remove-email-confirm-box')).toBeHidden();
  await expect(page.locator('#remove-account-email')).toBeFocused();
});

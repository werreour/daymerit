import { test, expect } from '@playwright/test';
import { z } from 'zod';
import { deferred, makeProfile, mockBaseRoutes } from './support/api.js';
import { completeFirstDayTour } from './support/email-auth.js';

test('a foreground update restores the pending email change and its link waits for confirmation', async ({
  page,
  context,
  request,
}) => {
  const seed = await request.post('/__fixtures/recovery', {
    headers: { 'x-preview-fixture': 'verified' },
  });
  const current = await seed.text();
  const next = `new-${crypto.randomUUID()}@example.test`;
  await page.goto('/');
  await page.locator('#auth-email').fill(current);
  await page.locator('#auth-password').fill('Daymerit-preview-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await completeFirstDayTour(page);
  await page.locator('#settings-trigger').click();
  await page.locator('#linked-email-toggle').click();
  await page.locator('#change-email-settings summary').click();
  await page.locator('#change-account-email').fill(next);
  await page.locator('#change-email-submit').click();
  await expect(page.locator('#approval-proof')).toBeVisible();
  await expect(page).toHaveURL(/#change=[a-f0-9-]+$/);
  const messages = async () =>
    z
      .object({ messages: z.array(z.object({ recipient: z.string(), text: z.string() })) })
      .parse(await (await request.get('/api/auth/email-preview')).json()).messages;
  const approval = (await messages()).find(
    (item) => item.recipient === current && item.text.includes(next),
  );
  const link = approval?.text.match(/http[^\s]+#change=[a-f0-9-]+\.[a-f0-9]{43}/)?.[0];
  if (!link) {
    throw Error('Missing change confirmation link');
  }
  expect(approval?.text).toMatch(/[a-f0-9]{10}$/);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.route(
    '**/version.json',
    (route) => route.fulfill({ json: { buildId: '0'.repeat(64) } }),
    { times: 1 },
  );
  const updating = page.waitForResponse((response) => response.url().endsWith('/sw-update.html'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await updating;
  await expect(page.locator('#resume-code')).toBeVisible();
  await expect(page.locator('#resume-change')).toContainText(next);
  const damagedLink = `${link.slice(0, -1)}${link.endsWith('0') ? '1' : '0'}`;
  const pending = deferred();
  await context.route(
    '**/api/account/email/change/pending',
    async (route) => {
      await pending.promise;
      await route.continue();
    },
    { times: 1 },
  );
  const progress = page.locator('#resume-change progress');
  try {
    await page.goto(damagedLink);
    await expect(progress).toBeVisible();
  } finally {
    pending.resolve();
  }
  await expect(progress).toBeHidden();
  const confirm = page.locator('#resume-change button[type=submit]');
  await confirm.click();
  await expect(page.locator('#resume-code')).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.goto(link);
  await expect(page.locator('#resume-change')).toContainText(next);
  await expect(page.locator('#resume-code')).toBeHidden();
  await expect(page).toHaveURL(/#change=[a-f0-9-]+$/);
  expect((await messages()).some((message) => message.recipient === next)).toBe(false);
  await page.locator('#resume-change button[type=submit]').click();
  await expect(page.locator('#change-title')).toHaveText('Check your new inbox');
  expect((await messages()).filter((message) => message.recipient === next)).toHaveLength(1);
  await page.goto(link);
  await expect(page.locator('#resume-change [role=alert]')).toBeVisible();
  expect((await messages()).filter((message) => message.recipient === next)).toHaveLength(1);
});

test('a change link opened without its session directs the user back to their original browser', async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.goto(`/#change=${id}.${'a'.repeat(43)}`);
  await expect(page.locator('#resume-change [role=alert]')).toHaveText(
    'Open this link in the browser where you requested the email change.',
  );
  expect(new URL(page.url()).hash).toBe(`#change=${id}`);
  await expect(page.locator('#resume-code')).toHaveCount(0);
});

test('a change prompt closes after another tab switches accounts', async ({ page }) => {
  let active = 'owner-a';
  await mockBaseRoutes(page, () => makeProfile({ id: active }), { seenAccounts: ['owner-b'] });
  let calls = 0;
  await page.route('**/api/account/email/change/pending', (route) => {
    calls++;
    return route.fulfill({ json: { target: 'new@example.test', expiresAt: Date.now() + 60000 } });
  });
  await page.goto(`/#change=${crypto.randomUUID()}`);
  await expect(page.locator('#resume-code')).toBeVisible();
  active = 'owner-b';
  await expect
    .poll(async () => {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      return new URL(page.url()).hash;
    })
    .toBe('');
  await expect(page.locator('#resume-change')).toHaveCount(0);
  expect(calls).toBe(1);
});

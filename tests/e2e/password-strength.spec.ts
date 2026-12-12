import { test, expect } from '@playwright/test';
import { z } from 'zod';
import { completeFirstDayTour } from './support/email-auth.js';

test('new passwords use strength, lazy dictionaries are cached, and short passwords can sign in', async ({
  page,
  request,
}) => {
  let dictionaries = 0;
  let completions = 0;
  page.on('request', (event) => {
    if (/\/password-strength-[a-f0-9]{16}\.js$/.test(event.url())) {
      dictionaries++;
    }
    if (event.url().endsWith('/api/auth/email/complete')) {
      completions++;
    }
  });
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  expect(dictionaries, 'No dictionary download for login').toBe(0);
  const email = `strength-${crypto.randomUUID()}@example.test`;
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#registration-agreement').check();
  await page.getByRole('button', { name: 'Send verification email', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  const outbox = z
    .object({ messages: z.array(z.object({ recipient: z.string(), text: z.string() })) })
    .parse(await (await request.get('/api/auth/email-preview')).json());
  const link = outbox.messages
    .find((item) => item.recipient === email)
    ?.text.match(/http[^\s]+#email=[\w-]+/)?.[0];
  if (!link) {
    throw Error('Missing verification link');
  }
  const firstDictionary = page.waitForResponse((response) =>
    /\/password-strength-[a-f0-9]{16}\.js$/.test(response.url()),
  );
  await page.goto(link);
  const loaded = await firstDictionary;
  expect(loaded.fromServiceWorker()).toBe(true);
  await expect(page.locator('#auth-password')).not.toHaveAttribute('minlength');
  await expect(page.locator('#auth-password')).not.toHaveAttribute('maxlength');
  await page.locator('#registration-agreement').check();
  await page.locator('#auth-password').fill('a'.repeat(100));
  await expect(page.locator('#password-help')).toHaveAttribute('data-strength', /^[01]$/);
  await page.getByRole('button', { name: 'Save password', exact: true }).click();
  await expect(page.locator('#connection-message')).toContainText('less predictable');
  expect(completions).toBe(0);
  await page.locator('#auth-password').fill('x'.repeat(257));
  await expect(page.locator('#auth-password')).toHaveValue('x'.repeat(257));
  await page.getByRole('button', { name: 'Save password', exact: true }).click();
  await expect(page.locator('#connection-message')).toContainText('at most 256');
  expect(completions).toBe(0);
  const dictionaryUrl = loaded.url();
  await expect
    .poll(() => page.evaluate(async (url) => !!(await caches.match(url)), dictionaryUrl))
    .toBe(true);
  const cachedDictionary = page.waitForResponse((response) => response.url() === dictionaryUrl);
  // The fragment is cleared on capture. Reload cannot recover a token from history.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await page.goto(link);
  expect((await cachedDictionary).fromServiceWorker()).toBe(true);
  const agreementVisibleAfterReload = await page.locator('#registration-agreement').isVisible();
  if (agreementVisibleAfterReload) {
    await page.locator('#registration-agreement').check();
  }
  await page.locator('#auth-password').fill('Z8!qT5@mR2');
  await page.getByRole('button', { name: 'Save password', exact: true }).click();
  await expect(page.locator('#calendar-screen')).toBeVisible();
  expect(completions).toBe(1);
  await completeFirstDayTour(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor();
  const before = dictionaries;
  await page.locator('#auth-email').fill(email);
  const agreementVisibleAfterLogout = await page.locator('#registration-agreement').isVisible();
  if (agreementVisibleAfterLogout) {
    await page.locator('#registration-agreement').check();
  }
  await page.locator('#auth-password').fill('Z8!qT5@mR2');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#calendar-screen')).toBeVisible();
  expect(dictionaries, 'Existing password login does not load the checker').toBe(before);
});

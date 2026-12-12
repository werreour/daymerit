import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { signup } from './support/email-auth.js';

test('in-place password renewal resumes only the approved local OAuth request', async ({
  page,
  request,
}) => {
  const email = await signup(page, request);
  const redirect = 'http://127.0.0.1:55335/oauth/callback';
  const registration = await request.post('/oauth/register', {
    data: { client_name: 'OpenCode', redirect_uris: [redirect] },
  });
  const { client_id } = z.object({ client_id: z.string() }).parse(await registration.json());
  const query = new URLSearchParams({
    client_id,
    redirect_uri: redirect,
    response_type: 'code',
    code_challenge: 'a'.repeat(43),
    code_challenge_method: 'S256',
    scope: 'calendar:read',
    state: 'demo-state',
  });
  await page.goto(`/oauth/authorize?${query.toString()}`);
  await expect(page.locator('#oauth-return-host')).toContainText('Local application');
  await expect(page.locator('#oauth-return-host')).toContainText('127.0.0.1:55335');
  await expect(page.locator('#oauth-app-name')).toHaveText('OpenCode');
  await expect(page.locator('#oauth-account')).toContainText(email);
  let approved = 0;
  let submissions = 0;
  await page.route('**/api/oauth/consent', async (route) => {
    submissions += 1;
    if (submissions <= 2) {
      await route.fulfill({ status: 401, json: { code: 'RECENT_AUTH_REQUIRED', error: 'Renew' } });
      return;
    }
    approved += 1;
    await route.continue();
  });
  await page.route('http://127.0.0.1:55335/**', (route) => route.fulfill({ body: 'Authorized' }));
  await page.locator('#oauth-approve').click();
  const input = page.locator('#approval-proof');
  await expect(input).toBeVisible();
  await input.fill('wrong-password');
  await input.press('Enter');
  await expect(page.locator('#approval-dialog [role=alert]')).toHaveText('Incorrect password.');
  await page.keyboard.press('Escape');
  await expect(page.locator('#approval-dialog')).toBeHidden();
  await expect(page.locator('#oauth-dialog')).toBeVisible();
  expect(approved).toBe(0);
  await page.locator('#oauth-approve').click();
  await input.fill('browser-test-password-123');
  await input.press('Enter');
  await expect(page).toHaveURL(/127\.0\.0\.1:55335\/oauth\/callback\?.*code=/);
  expect(approved).toBe(1);
});

test('email fragments are cleared before inspection and malformed responses return to the signed-in account', async ({
  page,
  request,
}) => {
  await signup(page, request);
  const token = 'x'.repeat(43);
  let inspectedUrl = '';
  await page.route('**/api/auth/email/inspect', async (route) => {
    inspectedUrl = page.url();
    await route.fulfill({ json: { purpose: 'reset' } });
  });
  await page.goto(`/?month=2026-03&tag=stay#keep=yes&email=${token}&other=1`);
  await expect(page.locator('#calendar-screen')).toBeVisible();
  const inspected = new URL(inspectedUrl);
  expect(inspected.hash).toBe('#keep=yes&other=1');
  expect(inspected.searchParams.get('tag')).toBe('stay');
  expect(page.url()).not.toContain(token);
  await page.reload();
  await expect(page.locator('#calendar-screen')).toBeVisible();
});

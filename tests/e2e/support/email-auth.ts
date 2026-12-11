import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { z } from 'zod';

const outbox = z.object({
  messages: z.array(z.object({ recipient: z.string(), text: z.string() })),
});
export async function emailLink(request: APIRequestContext, email: string): Promise<string> {
  const result = outbox.parse(await (await request.get('/api/auth/email-preview')).json());
  const message = result.messages.find((item) => item.recipient === email);
  const link = message?.text.match(/http[^\s]+#email=[\w-]+/)?.[0];
  if (!link) {
    throw Error('Missing local verification email');
  }
  return link;
}
export async function signup(
  page: Page,
  request: APIRequestContext,
  options?: { dismissTour?: boolean },
) {
  const email = `browser-${crypto.randomUUID()}@example.test`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.locator('#auth-email').fill(email);
  await page.locator('#registration-agreement').check();
  await page.getByRole('button', { name: 'Send verification email', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await emailLink(request, email));
  await expect(page.getByRole('heading', { name: 'Choose your password' })).toBeVisible();
  await page.locator('#registration-agreement').check();
  await page.locator('#auth-password').fill('browser-test-password-123');
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/auth/email/complete') && response.status() === 200,
    ),
    page.getByRole('button', { name: 'Save password', exact: true }).click(),
  ]);
  await expect(page.locator('#calendar-screen')).toBeVisible();
  if (options?.dismissTour !== false) {
    const closeTour = page.locator('#first-day-spotlight-close');
    await expect(closeTour).toBeVisible();
    await closeTour.click();
    await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  }
  return email;
}

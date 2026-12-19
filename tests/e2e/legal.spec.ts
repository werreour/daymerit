import { INFO } from './support/origins.js';
import { SUPPORT_EMAIL } from '../../src/browser/site.js';
import { test, expect } from './support/origins.js';

test('public notices are accessible before sign-in and independent of the application cache', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        }),
      );
    }
  });
  await page.locator('.auth-legal').getByRole('link', { name: 'Terms of use' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of use');
  await expect(page.getByRole('main')).toContainText('at least one month');
  await expect(page.getByRole('main')).toContainText('inactivity');
  for (const name of ['Telegram', 'WhatsApp', 'Meta', 'Discord']) {
    await expect(page.getByRole('main')).toContainText(name);
  }
  const providers = /xAI|OpenAI|ChatGPT|Anthropic|Gemini/i;
  const terms = page.getByRole('main').locator('p');
  const processing =
    'may use xAI, Google Gemini or OpenAI (the company behind ChatGPT) to process messages';
  const transcription = 'Any of these providers may also transcribe voice messages and audio files';
  const botTerms = terms.filter({ hasText: 'may use xAI' });
  await expect(botTerms).toContainText(processing);
  await expect(botTerms).toContainText(transcription);
  const apiTerms = [
    ['xAI', 'https://x.ai/legal/terms-of-service-enterprise'],
    ['Google Gemini', 'https://ai.google.dev/gemini-api/terms'],
    ['OpenAI', 'https://openai.com/policies/services-agreement/'],
  ] as const;
  for (const [name, url] of apiTerms) {
    await expect(botTerms.getByRole('link', { name, exact: true })).toHaveAttribute('href', url);
  }
  const connection = terms.filter({ hasText: 'through MCP' });
  await expect(connection).toBeVisible();
  await expect(connection).not.toContainText(providers);
  await expect(page.getByRole('main')).toContainText('Nothing here excludes rights');
  await page
    .getByRole('navigation', { name: 'Legal pages' })
    .getByRole('link', { name: 'Privacy' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy notice');
  await expect(page.getByRole('main')).toContainText('not end-to-end encrypted');
  const recipients = page.getByRole('main').getByRole('listitem');
  const ai = recipients.filter({ hasText: 'AI providers.' });
  await expect(ai).toContainText(processing);
  await expect(ai).toContainText(
    'When a provider offers an option to disable saved response history for a request, we use it.',
  );
  for (const [provider, url] of apiTerms) {
    await expect(
      ai.getByRole('link', { name: `${provider} API terms`, exact: true }),
    ).toHaveAttribute('href', url);
  }
  await expect(recipients.filter({ hasText: 'Voice messages and audio files.' })).toContainText(
    transcription,
  );
  const assistants = recipients.filter({ hasText: 'Assistants you authorize' });
  await expect(assistants).toContainText('through MCP');
  await expect(assistants).not.toContainText(providers);
  for (const [name, policy] of [
    ['Telegram', 'https://telegram.org/privacy'],
    ['WhatsApp', 'https://www.whatsapp.com/legal/privacy-policy'],
    ['Discord', 'https://discord.com/privacy'],
    ['xAI', 'https://x.ai/legal/privacy-policy'],
    ['OpenAI', 'https://openai.com/policies/privacy-policy/'],
    ['Google Gemini', 'https://policies.google.com/privacy'],
  ] as const) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', policy);
  }
  await expect(page.getByRole('main')).toContainText(SUPPORT_EMAIL);
  expect(await page.locator('style').count()).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('main').evaluate(async (main) => {
    await Promise.all(main.getAnimations().map((animation) => animation.finished));
  });
  await page.screenshot({ path: `output/ui-review/legal-privacy-${testInfo.project.name}.png` });
  expect(new URL(page.url()).origin).toBe(INFO);
  expect((await page.reload())?.fromServiceWorker()).toBe(false);
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of use');
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
});

test('signed-in Settings links to the same public terms', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('.settings-legal').getByRole('link', { name: 'Terms of use' }).click();
  await expect(page).toHaveURL(/\/terms\?theme=(system|dark|light)$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms of use');
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
});

test('registration requires an unchecked agreement without changing existing sign-in', async ({
  page,
}) => {
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
  let sends = 0;
  await page.route('**/api/auth/register', async (route) => {
    sends++;
    await route.fulfill({ json: { status: 'check_email' }, status: 202 });
  });
  await page.goto('/');
  await expect(page.locator('#registration-agreement')).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Continue with Telegram', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  const agreement = page.locator('#registration-agreement');
  await expect(page.locator('#registration-agreement-row')).toContainText(
    'and have read the Privacy notice',
  );
  await expect(agreement).not.toBeChecked();
  expect((await agreement.boundingBox())?.height).toBe(20);
  const spacing = await page.locator('#registration-agreement-row').evaluate((row) => {
    const checkbox = row.querySelector('input')!.getBoundingClientRect();
    const text = row.querySelector('span')!.getBoundingClientRect();
    const email = document.querySelector('#auth-email')!.getBoundingClientRect();
    const submit = document.querySelector('#email-auth-submit')!.getBoundingClientRect();
    return {
      alignedTop: checkbox.top - text.top,
      alignedLeft: checkbox.left - email.left,
      textGap: text.left - checkbox.right,
      before: checkbox.top - email.bottom,
      after: submit.top - text.bottom,
    };
  });
  expect(spacing.alignedTop).toBeCloseTo(0, 1);
  expect(spacing.alignedLeft).toBeCloseTo(0, 1);
  expect(spacing.textGap).toBe(12);
  expect(spacing.before).toBe(20);
  expect(spacing.after).toBe(20);
  await expect(agreement).toHaveAttribute('required', '');
  await page.locator('#auth-email').fill('consent@example.test');
  await page.getByRole('button', { name: 'Send verification email' }).click();
  expect(sends).toBe(0);
  expect(
    await agreement.evaluate((input) => (input as HTMLInputElement).validity.valueMissing),
  ).toBe(true);
  await expect(
    page.getByRole('button', { name: 'Continue with Telegram', exact: true }),
  ).toBeVisible();
  await expect(page.locator('#registration-agreement-row a').first()).toHaveAttribute(
    'target',
    '_blank',
  );
  await agreement.check();
  await page.getByRole('button', { name: 'Send verification email' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  expect(sends).toBe(1);
});

for (const path of ['/privacy', '/terms']) {
  test(`the app no longer serves ${path}`, async ({ request }) => {
    for (const suffix of ['', '.html']) {
      expect((await request.get(path + suffix, { maxRedirects: 0 })).status()).toBe(404);
    }
    const notice = await request.get(INFO + path);
    expect(notice.status()).toBe(200);
    expect(await notice.text()).not.toContain('serviceWorker');
  });
}

test('dark landing sections retain their high-contrast keyboard ring in the light theme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto(INFO);
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  for (const section of ['#start', 'section[aria-labelledby="finish-title"]']) {
    const control = page.locator(section).locator('button, a[href]').first();
    await page.keyboard.press('Tab');
    await control.focus();
    await expect(control).toHaveCSS('outline-color', 'rgb(96, 155, 248)');
    await expect(control).toHaveCSS('outline-style', 'solid');
  }
});

test('legal navigation keeps a preview theme without persisting it on the other origin', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?theme=dark');
  const dark = async () => expect(page.locator('html')).toHaveClass(/dark/);
  await dark();
  await page.locator('.auth-legal').getByRole('link', { name: 'Terms of use' }).click();
  await expect(page).toHaveURL(`${INFO}/terms?theme=dark`);
  await dark();
  await page
    .getByRole('navigation', { name: 'Legal pages' })
    .getByRole('link', { name: 'Privacy' })
    .click();
  await expect(page).toHaveURL(`${INFO}/privacy?theme=dark`);
  await dark();
  await page.getByRole('link', { name: 'About Daymerit' }).click();
  await expect(page).toHaveURL(`${INFO}/?theme=dark`);
  await expect(page.locator('footer a[href="/terms?theme=dark"]')).toBeVisible();
  await expect(page.locator('footer a[href="/privacy?theme=dark"]')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('ritm-theme'))).toBeNull();
});

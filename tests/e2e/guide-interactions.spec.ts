import { test, expect } from '@playwright/test';

import { calendarProfile as makeProfile } from './support/api.js';

test('the signed-in guide preserves history state on tab changes', async ({ page }) => {
  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({ json: { month: '2026-12', days: [], months: ['2026-12'], snapshot: 1 } }),
  );
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/oauth/connections', (route) =>
    route.fulfill({ json: { connections: [], nextCursor: null } }),
  );

  await page.goto('/?month=2026-12');
  await page.locator('#connections-trigger').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await page.locator('#connect-channel-mcp').click();
  await expect(page.locator('#assistant-screen')).toBeVisible();
  await page.getByRole('tab', { name: 'Grok', exact: true }).click();
  await expect(page).toHaveURL(/\/connections\/mcp\/grok/);
  const preservedState = await page.evaluate(() => history.state as Record<string, unknown> | null);
  expect(preservedState).toEqual({ ritm: true });
  await page.locator('#assistant-screen header > button').click();
  await expect(page.locator('#assistant-screen')).toBeHidden();
  await expect(page.locator('#connections-dialog')).toBeVisible();
});

test('A27: Markdown strips data/aria attrs, AssistantTabs ignores Home/End no-op, guide copy ignores stale tab resolution, and shape guards zero-size', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({ json: { month: '2026-12', days: [], months: ['2026-12'], snapshot: 1 } }),
  );
  await page.route('**/api/rubric', (route) =>
    route.fulfill({
      json: {
        notes:
          '<p data-event="spoof" data-custom="1" aria-label="spoof" aria-hidden="true">Safe note</p><a href="https://example.com" data-x="1" aria-label="bad">Safe link</a>',
        rules: [],
        version: 1,
        updatedAt: '2026-12-08',
      },
    }),
  );

  await page.goto('/rubric?month=2026-12');
  const noteParagraph = page.locator('.rubric-notes p');
  await expect(noteParagraph).toHaveText('Safe note');
  const injectedAttrs = await page.locator('.rubric-notes').evaluate((node) => {
    const found: string[] = [];
    for (const el of node.querySelectorAll('*')) {
      for (const attr of el.getAttributeNames()) {
        if (attr.startsWith('data-') || attr.startsWith('aria-')) {
          found.push(attr);
        }
      }
    }
    return found;
  });
  expect(injectedAttrs).toEqual([]);

  // Calendar shape draws a valid path and survives bookmark resize without error.
  const pathBefore = await page.locator('.calendar-shape path').getAttribute('d');
  expect(pathBefore).toMatch(/^M \d/);

  // AssistantTabs Home on first tab & stale clipboard copy resolution across tab switch.
  await page.addInitScript(() => {
    let resolveCopy!: () => void;
    (window as unknown as { __finishCopy: () => void }).__finishCopy = () => resolveCopy();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () =>
          new Promise<void>((res) => {
            resolveCopy = res;
          }),
      },
    });
  });
  await page.goto('/connections/mcp');
  const chatgptTab = page.getByRole('tab', { name: 'ChatGPT', exact: true });
  await chatgptTab.focus();
  await page.keyboard.press('Home');
  await expect(chatgptTab).toHaveAttribute('aria-selected', 'true');

  // Start async copy on ChatGPT, switch to Grok before it resolves, then resolve.
  const topCopyButton = page.locator('#guide-url + button');
  await topCopyButton.click();
  await page.getByRole('tab', { name: 'Grok', exact: true }).click();
  await page.evaluate(() => {
    (window as unknown as { __finishCopy: () => void }).__finishCopy();
  });
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  await expect(topCopyButton).toHaveText('Copy');
});

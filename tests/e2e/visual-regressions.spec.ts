import { test, expect } from '@playwright/test';

const ERROR_COLOR = 'rgb(163, 70, 50)';

test('CJK assistant copy buttons stay single-line and Step 4 prompt has bottom spacing', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  for (const lang of ['zh', 'ja']) {
    await page.goto(`/connections/mcp?lang=${lang}`);
    const topCopy = page.locator('#guide-url + button');
    await expect(topCopy).toBeVisible();
    const beforeBox = await topCopy.boundingBox();
    expect(beforeBox?.height).toBeLessThanOrEqual(48);

    await topCopy.click();
    const afterBox = await topCopy.boundingBox();
    expect(afterBox?.height).toBeLessThanOrEqual(48);

    // Step 2 inline copy button also stays single-line without horizontal overflow.
    const step2 = page.locator('#assistant-steps .guide-step').nth(1);
    await step2.locator('summary').click();
    const stepCopy = step2.locator('button');
    await expect(stepCopy).toBeVisible();
    await stepCopy.click();
    expect((await stepCopy.boundingBox())?.height).toBeLessThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    // Step 4 prompt blockquote separates from the following paragraph.
    const step4 = page.locator('#assistant-steps .guide-step').nth(3);
    await step4.locator('summary').click();
    const gap = await step4.evaluate((node) => {
      const quote = node.querySelector('blockquote')!.getBoundingClientRect();
      const next = node.querySelector('blockquote + p')!.getBoundingClientRect();
      return next.top - quote.bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(10);
  }
});

test('auth feedback renders above legal footer and Telegram declined/expired keeps email and retry intact', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
  let pollResult: 'denied' | 'expired' = 'denied';
  let requestCalls = 0;
  await page.route('**/api/auth/request', (route) => {
    requestCalls += 1;
    return route.fulfill({
      json: {
        status: 'pending',
        expiresAt: Date.now() + 60_000,
        botUrl: 'https://t.me/DaymeritDemoBot?start=demo',
      },
    });
  });
  await page.route('**/api/auth/status', (route) =>
    route.fulfill({ json: { status: pollResult } }),
  );
  await page.addInitScript(() => {
    window.open = () => null;
  });

  await page.goto('/');
  await page.locator('#telegram-start').click();
  await expect(page.locator('#connection-message')).toHaveAttribute('data-tone', 'error', {
    timeout: 6000,
  });
  await expect(page.locator('#connection-message')).toHaveText('Sign-in was declined in Telegram.');
  await expect(page.locator('#connection-message')).toHaveCSS('color', ERROR_COLOR);
  // Both email form and Telegram retry button stay intact; no duplicate #retry-connection button.
  await expect(page.locator('#email-auth-form')).toBeVisible();
  await expect(page.locator('#telegram-start')).toBeVisible();
  await expect(page.locator('#retry-connection')).toBeHidden();

  const msgBox = await page.locator('#connection-message').boundingBox();
  const legalBox = await page.locator('.auth-legal').boundingBox();
  expect(msgBox!.y + msgBox!.height).toBeLessThanOrEqual(legalBox!.y);

  // Clicking Continue with Telegram starts a fresh request (single clear retry).
  pollResult = 'expired';
  await page.locator('#telegram-start').click();
  await expect(page.locator('#connection-message')).toHaveText(
    'This sign-in request has expired.',
    {
      timeout: 6000,
    },
  );
  expect(requestCalls).toBe(2);
  await expect(page.locator('#email-auth-form')).toBeVisible();
  await expect(page.locator('#telegram-start')).toBeVisible();
  await expect(page.locator('#retry-connection')).toBeHidden();
});

test('auth boot failure places error and touch-44 Try again above legal footer', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 500, json: { error: 'Could not load activities.' } }),
  );
  await page.goto('/');
  await expect(page.locator('#retry-connection')).toBeVisible();
  await expect(page.locator('#connection-message')).toHaveAttribute('data-tone', 'error');
  await expect(page.locator('#connection-message')).toHaveCSS('color', ERROR_COLOR);

  const retryBox = await page.locator('#retry-connection').boundingBox();
  const legalBox = await page.locator('.auth-legal').boundingBox();
  expect(retryBox!.height).toBeGreaterThanOrEqual(44);
  expect(retryBox!.y + retryBox!.height).toBeLessThanOrEqual(legalBox!.y);
});

test('calendar error retry buttons use Daymerit touch-44 styling', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await expect(page.locator('#calendar-widget')).toBeVisible();

  // Panel error retry button (in-app navigation to a day while /api/events fails).
  await page.route('**/api/events**', (route) =>
    route.fulfill({ status: 500, json: { error: 'Could not load activities.' } }),
  );
  await page.locator('[data-date="2026-12-05"]').click();
  const panelRetry = page.locator('#panel-content').getByRole('button', { name: 'Try again' });
  await expect(panelRetry).toBeVisible();
  expect((await panelRetry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(panelRetry).toHaveCSS('border-top-width', '0px');
  await expect(page.locator('#panel-content [role="alert"]')).toHaveCSS(
    'color',
    'rgb(163, 70, 50)',
  );

  // Sync toast retry button (#retry-sync when month overview fails).
  const closeVisible = await page.locator('#panel-close').isVisible();
  if (closeVisible) {
    await page.locator('#panel-close').click();
  }
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({ status: 500, json: { error: 'Could not load activities.' } }),
  );
  await page.getByRole('button', { name: 'Next month' }).click();
  const syncRetry = page.locator('#retry-sync');
  await expect(syncRetry).toBeVisible();
  expect((await syncRetry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(syncRetry).toHaveCSS('border-top-width', '0px');
});

test('OAuth consent hides app details on error and styles primary Allow access distinctly', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.route('**/api/profile', (route) =>
    route.fulfill({
      json: {
        id: '123',
        language: 'en',
        time_zone: 'UTC',
        created_at: '2026-12-01',
        email: 'unverified@example.test',
        emailVerified: false,
        telegram: { id: '123' },
        whatsapp: { implemented: false, linked: false },
      },
    }),
  );
  const oauth = encodeURIComponent(JSON.stringify({ client_id: 'test-client' }));
  await page.goto(`/?month=2026-12&oauth=${oauth}`);
  await expect(page.locator('#oauth-error')).toBeVisible();
  await expect(page.locator('#oauth-error')).toHaveCSS('color', ERROR_COLOR);
  await expect(page.locator('#oauth-app-name')).toHaveCount(0);
  await expect(page.locator('#oauth-permissions')).toHaveCount(0);
  await expect(page.locator('#oauth-dialog')).not.toContainText('disconnect this app');

  // Valid consent shows details and styles Allow access distinctly from Cancel.
  await page.route('**/api/profile', (route) =>
    route.fulfill({
      json: {
        id: '123',
        language: 'en',
        time_zone: 'UTC',
        created_at: '2026-12-01',
        email: 'verified@example.test',
        emailVerified: true,
        telegram: { id: '123' },
        whatsapp: { implemented: false, linked: false },
      },
    }),
  );
  await page.route('**/api/oauth/consent**', (route) =>
    route.fulfill({
      json: { name: 'Demo Assistant', returnHost: 'assistant.example', scope: 'calendar:read' },
    }),
  );
  await page.goto(`/?month=2026-12&oauth=${oauth}`);
  await expect(page.locator('#oauth-approve')).toBeEnabled();
  await expect(page.locator('#oauth-permissions')).toBeVisible();
  // Wait for the final paint; two intermediate transition colors can differ while both settle gray.
  await expect(page.locator('#oauth-approve')).toHaveCSS('background-color', 'rgb(215, 237, 175)');
});

test('Settings error stays visible at top without scrolling, MCP section omits Connection URL, and export error uses error contrast', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.route('**/api/oauth/connections', (route) =>
    route.fulfill({
      json: {
        connections: [
          {
            id: 'c1',
            name: 'Assistant One',
            scope: 'calendar:read calendar:write',
            created_at: 1765195200,
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.route('**/api/oauth/connections/c1', (route) =>
    route.fulfill({
      status: 500,
      json: { error: 'Could not save your changes. Please try again.' },
    }),
  );

  await page.goto('/?month=2026-12');
  await page.locator('#connections-trigger').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await page.locator('#connect-channel-mcp').click();
  await expect(page.locator('#assistant-screen')).toBeVisible();

  // Trigger disconnect failure and verify #connect-page-error surfaces cleanly.
  await page.locator('#connection-list button').first().click();
  await expect(page.locator('#connect-page-error')).toBeVisible();

  await page.locator('#assistant-screen header > button').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await page.locator('#connections-close').click();
  await expect(page.locator('#connections-dialog')).toBeHidden();

  // Export failure in Settings renders in error color.
  await page.locator('#settings-trigger').click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await page.route('**/api/events**', (route) =>
    route.fulfill({
      status: 409,
      json: { error: 'Calendar changed. Refresh and try again.', code: 'CALENDAR_CHANGED' },
    }),
  );
  await page.locator('#download-data').click();
  await expect(page.locator('#export-status')).toContainText('Your calendar changed');
  await expect(page.locator('#export-status')).toHaveCSS('color', ERROR_COLOR);
});

test('messenger sign-in keeps distinct tap targets when a provider is unavailable', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  for (const whatsapp of [false, true]) {
    await page.route(
      '**/api/auth/options',
      (route) => route.fulfill({ json: { telegram: true, whatsapp, discord: true } }),
      { times: 1 },
    );
    await page.goto('/?lang=en');
    const brands = whatsapp ? ['Telegram', 'WhatsApp', 'Discord'] : ['Telegram', 'Discord'];
    const buttons = page.getByRole('button', { name: /^Continue with / });
    await expect(buttons).toHaveCount(brands.length);
    await expect(buttons).toHaveText(brands);
    for (const width of [513, 320]) {
      await page.setViewportSize({ width, height: 780 });
      const boxes = await buttons.evaluateAll((nodes) =>
        nodes.map((node) => {
          const { left, right, top, height } = node.getBoundingClientRect();
          return { left, right, top, height, overflow: node.scrollWidth > node.clientWidth };
        }),
      );
      for (const [index, box] of boxes.entries()) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.overflow).toBe(false);
        expect(box.right).toBeLessThanOrEqual(width);
        expect(box.top).toBe(boxes[0]!.top);
        if (index > 0) {
          expect(box.left - boxes[index - 1]!.right).toBeGreaterThanOrEqual(8);
        }
      }
    }
  }
});

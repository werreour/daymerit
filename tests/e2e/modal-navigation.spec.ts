import { expect, test } from '@playwright/test';
import { mockBaseRoutes, makeProfile } from './support/api.js';

for (const [trigger, id] of [
  ['settings-trigger', 'settings-dialog'],
  ['connections-trigger', 'connections-dialog'],
  ['pick-month', 'month-picker'],
  ['oauth', 'oauth-dialog'],
] as const) {
  test(`focus wraps inside ${id} when controls change`, async ({ page }) => {
    const account = makeProfile({ id: 'test', emailVerified: trigger !== 'oauth' });
    await mockBaseRoutes(page, () => account);
    if (trigger === 'oauth') {
      const value = encodeURIComponent(JSON.stringify({ client_id: 'client' }));
      await page.goto(`/?oauth=${value}`);
    } else {
      await page.goto('/');
      await page.locator(`#${trigger}`).click();
    }
    const dialog = page.locator(`#${id}`);
    await expect(dialog).toBeVisible();
    // Make the first and last stops unambiguous independently of the dialog's content.
    await dialog.evaluate((element) => {
      const first = document.createElement('button');
      first.id = 'tab-first';
      const last = document.createElement('button');
      last.id = 'tab-last';
      element.prepend(first);
      element.append(last);
    });
    const first = dialog.locator('#tab-first');
    const last = dialog.locator('#tab-last');
    await first.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(last).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await dialog.evaluate((element) => {
      for (const child of element.children) {
        if (child instanceof HTMLElement && child.id !== 'tab-first') {
          child.inert = true;
        }
      }
    });
    await page.keyboard.press('Tab');
    await expect(first).toBeFocused();
    await first.evaluate((element) => element.setAttribute('disabled', ''));
    await page.keyboard.press('Tab');
    await expect(dialog).toBeFocused();
  });
}

test('Escape dismisses the top layer above a day journal', async ({ page, isMobile }) => {
  await mockBaseRoutes(page, () => makeProfile({ id: 'test' }));
  await page.goto('/day/2026-12-05');
  const panel = page.locator('#side-panel');
  await expect(panel).toBeVisible();
  const menu = page.locator('#calendar-language');
  if (isMobile) {
    await expect(panel).toHaveAttribute('role', 'dialog');
    await page.keyboard.press('Tab');
    await expect(panel.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    return;
  }
  await menu.click();
  const options = page.locator('#calendar-language-options');
  await expect(options).toBeVisible();
  await menu.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(options).toBeVisible();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(options).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(page).toHaveURL(/\/day\/2026-12-05$/);
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

test('the signed-out brand link returns to root from nested URLs', async ({ page }) => {
  for (const path of ['/day/2026-12-05/event/a', '/connections/mcp/claude']) {
    await page.goto(path);
    await page.getByRole('link', { name: 'Daymerit', exact: true }).click();
    await expect(page).toHaveURL(/:\d+\/$/);
    await expect(page.locator('#auth-heading')).toBeVisible();
  }
});

test('navigation retains language previews and independent fragments', async ({ page }) => {
  await mockBaseRoutes(page, () => makeProfile({ id: 'test' }));
  await page.goto('/month/2026-12?lang=fr#notes');
  await page.locator('#settings-trigger').click();
  await expect(page).toHaveURL(/\/settings\?[^#]*lang=fr#notes$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.goBack();
  await expect(page).toHaveURL(/\/month\/2026-12\?lang=fr#notes$/);
});

test('a nested approval consumes Escape without closing Settings or clearing the draft', async ({
  page,
}) => {
  await mockBaseRoutes(page, () => makeProfile({ id: 'test' }));
  await page.route('**/api/account/email/change', (route) =>
    route.fulfill({
      status: 202,
      json: {
        status: 'approval_required',
        account: 'test',
        channel: 'email',
        challenge: crypto.randomUUID(),
      },
    }),
  );
  await page.goto('/settings');
  const dialog = page.locator('#settings-dialog');
  await page.locator('#linked-email-toggle').click();
  await page.locator('#change-email-settings summary').click();
  const email = page.locator('#change-account-email');
  await email.fill('test2@example.test');
  await email.press('Enter');
  const proof = page.locator('#approval-proof');
  await expect(proof).toBeVisible();
  await proof.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#approval-dialog button[type=button]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(proof).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(email).toHaveValue('test2@example.test');
  await page.keyboard.press('Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('a transient Telegram status error retries polling without resending the operation', async ({
  page,
}) => {
  await mockBaseRoutes(page, () => makeProfile({ id: 'test' }));
  let operations = 0;
  let polls = 0;
  await page.route('**/api/account/email/change', async (route) => {
    operations++;
    await route.fulfill({ status: 401, json: { code: 'RECENT_AUTH_REQUIRED', error: 'Renew' } });
  });
  const challenge = 'a'.repeat(43);
  await page.route('**/api/account/reauth', (route) =>
    route.fulfill({
      status: 202,
      json: {
        status: 'approval_required',
        channel: 'telegram',
        account: 'test',
        challenge,
        botUrl: `https://t.me/TestBot?start=auth_${challenge}`,
        expiresAt: Date.now() + 60000,
      },
    }),
  );
  await page.route('**/api/account/reauth/status?*', async (route) => {
    polls++;
    if (polls === 1) {
      await route.fulfill({ status: 503, json: { error: 'Unavailable' } });
      return;
    }
    await route.fulfill({ json: { status: 'denied' } });
  });
  await page.goto('/settings');
  await page.locator('#linked-email-toggle').click();
  await page.locator('#change-email-settings summary').click();
  const email = page.locator('#change-account-email');
  await email.fill('test2@example.test');
  await email.press('Enter');
  const openTelegram = page.getByRole('link', { name: 'Open Telegram', exact: true });
  await expect(openTelegram).toBeVisible();
  await expect
    .poll(async () => (await openTelegram.boundingBox())?.height)
    .toBeGreaterThanOrEqual(44);
  await expect(page.locator('#approval-dialog [role=alert]')).toHaveText(
    'Approval was declined in Telegram.',
    { timeout: 10000 },
  );
  expect(polls).toBe(2);
  expect(operations).toBe(1);
});

for (const viaSettings of [false, true]) {
  test(`Messengers returns in place to Connections from ${viaSettings ? 'Settings' : 'the calendar'}`, async ({
    page,
  }) => {
    await mockBaseRoutes(page, () => makeProfile({ id: 'transition-test' }));
    await page.goto('/');
    if (viaSettings) {
      await page.locator('#settings-trigger').click();
      await page.locator('#settings-connections-link').click();
    } else {
      await page.locator('#connections-trigger').click();
    }
    const open = page.locator('#connect-channel-messengers');
    await expect(open).toBeVisible();
    const surface = page.locator(viaSettings ? '#settings-dialog' : '#connections-dialog');
    const settle = () =>
      page.evaluate(async () => {
        await document.activeViewTransition?.finished;
      });
    await page.evaluate(() => {
      document.addEventListener('animationstart', (event) => {
        if (['guide-enter', 'guide-return'].includes(event.animationName)) {
          const root = document.documentElement;
          root.dataset.motion = `${(root.dataset.motion ?? '') + event.animationName} `;
        }
      });
      document.addEventListener('transitionrun', (event) => {
        if (
          event.propertyName === 'transform' &&
          event.target instanceof HTMLElement &&
          event.target.matches('[role="dialog"][data-sheet-open="true"]') &&
          document.documentElement.dataset.motion
        ) {
          document.documentElement.dataset.sheetMoved = 'true';
        }
      });
    });
    for (const back of ['button', 'history']) {
      await open.click();
      const button = page.locator('#assistant-screen header > button');
      await expect(button).toBeVisible();
      await settle();
      if (back === 'button') {
        await button.click();
      } else {
        await page.goBack();
      }
      await expect(open).toBeVisible();
      await settle();
      await expect(surface).toBeInViewport();
      await expect(page.locator('[role="dialog"]')).toHaveCount(1);
      expect(await page.locator('html').getAttribute('data-sheet-moved')).toBeNull();
    }
    await expect(page.locator('html')).toHaveAttribute(
      'data-motion',
      'guide-enter guide-return guide-enter guide-return ',
    );
  });
}

test('rapid history changes keep one set of Connections controls', async ({ page }) => {
  await mockBaseRoutes(page, () => makeProfile({ id: 'history-test' }));
  await page.goto('/');
  await page.locator('#settings-trigger').click();
  await expect(page).toHaveURL(/\/settings/);
  await page.locator('#settings-connections-link').click();
  await expect(page).toHaveURL(/\/connections/);
  const duplicates = await page.evaluate(async () => {
    const seen = new Set<string>();
    const observer = new MutationObserver(() => {
      const ids = new Set<string>();
      for (const element of document.querySelectorAll('[id]')) {
        if (ids.has(element.id)) {
          seen.add(element.id);
        }
        ids.add(element.id);
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['id'],
    });
    const travel = (steps: number) =>
      new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
        history.go(steps);
      });
    await travel(-2);
    // Deliberately interrupt the closing transition during its first 80 ms.
    await new Promise((resolve) => setTimeout(resolve, 80));
    await travel(2);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    observer.disconnect();
    return [...seen];
  });
  expect(duplicates).toEqual([]);
  await expect(page.locator('#connect-channel-messengers')).toBeVisible();
});

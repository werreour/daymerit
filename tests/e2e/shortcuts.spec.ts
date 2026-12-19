import { expect, test } from '@playwright/test';
import { APPLE_SHORTCUT_URL } from '../../src/browser/site.js';
import { SHORTCUT_TOKEN_PATTERN } from '../../src/shared/shortcut-api.js';
import { signup } from './support/email-auth.js';

test('Apple Shortcuts & Siri page creates, regenerates, and revokes a token', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await page.goto('/?month=2026-12');

  // Connections opens inside Settings. The Siri page then replaces the sheet.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await page.locator('#settings-connections-link').click();
  await expect(page.locator('#settings-dialog #connections-dialog')).toBeVisible();
  await expect(page.locator('#settings-connections-link')).toBeHidden();
  await page.locator('#connect-channel-siri').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await expect(page.locator('#assistant-screen')).toBeVisible();
  await expect(page).toHaveURL(/\/connections\/siri\/ios/);

  // Platform tabs switch cleanly between iPhone & iPad and Mac.
  await expect(page.locator('#siri-tab-ios')).toHaveAttribute('aria-selected', 'true');
  await page.locator('#siri-tab-mac').click();
  await expect(page.locator('#siri-tab-mac')).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/\/connections\/siri\/mac/);

  const section = page.locator('#shortcut-settings');
  await expect(section).toBeVisible();
  await expect(section.locator('#shortcut-status-label')).toHaveText('No shortcut token yet.');

  // Create token and verify it is shown once.
  await section.locator('#shortcut-issue-button').click();
  await expect(section.locator('#shortcut-token-reveal')).toBeVisible();
  const firstToken = (await section.locator('#shortcut-token-value').textContent())?.trim() ?? '';
  expect(firstToken).toMatch(SHORTCUT_TOKEN_PATTERN);
  await expect(section.locator('#shortcut-issue-button')).toHaveText('Regenerate token');
  await expect(section.locator('#shortcut-revoke-button')).toBeVisible();

  // One-click install link appears in Step 1 when configured; manual setup is hidden when template exists.
  const installLink = page.locator('#shortcut-install-link');
  if (APPLE_SHORTCUT_URL) {
    await expect(installLink).toHaveAttribute('href', APPLE_SHORTCUT_URL);
    await expect(section.locator('#shortcut-setup-details')).toHaveCount(0);
  } else {
    await expect(installLink).toHaveCount(0);
    await section.locator('#shortcut-setup-details summary').click();
    await expect(section.locator('#shortcut-endpoint-url')).toContainText('/shortcuts/message');
  }

  // Returning to Connections and reopening the Siri page hides the raw token while keeping Active status.
  await page.locator('#assistant-screen header > button').click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await page.locator('#connect-channel-siri').click();
  await expect(section.locator('#shortcut-token-reveal')).toHaveCount(0);
  await expect(section.locator('#shortcut-status-label')).toContainText('Active · Created');

  // Regenerating requires inline confirmation; Cancel dismisses it without rotating.
  await section.locator('#shortcut-issue-button').click();
  await expect(section.locator('#shortcut-confirm')).toBeVisible();
  await section.locator('#shortcut-cancel-button').click();
  await expect(section.locator('#shortcut-confirm')).toBeHidden();
  await expect(section.locator('#shortcut-token-reveal')).toHaveCount(0);

  await section.locator('#shortcut-issue-button').click();
  await section.locator('#shortcut-confirm-button').click();
  await expect(section.locator('#shortcut-token-reveal')).toBeVisible();
  const secondToken = (await section.locator('#shortcut-token-value').textContent())?.trim() ?? '';
  expect(secondToken).toMatch(SHORTCUT_TOKEN_PATTERN);
  expect(secondToken).not.toBe(firstToken);

  // The old clipboard request can settle after the next token is displayed.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () =>
          new Promise<void>((resolve) => {
            window.addEventListener('finish-copy', () => resolve(), { once: true });
          }),
      },
    });
  });
  const copy = section.locator('#copy-shortcut-token');
  await copy.click();
  await section.locator('#shortcut-issue-button').click();
  await section.locator('#shortcut-confirm-button').click();
  await expect(section.locator('#shortcut-token-value')).not.toHaveText(secondToken);
  await expect(copy).toBeVisible();
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('finish-copy'));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await expect(copy).toHaveText('Copy');

  // Revoking also requires inline confirmation, then clears the token.
  await section.locator('#shortcut-revoke-button').click();
  await expect(section.locator('#shortcut-confirm')).toBeVisible();
  await section.locator('#shortcut-confirm-button').click();
  await expect(section.locator('#shortcut-token-reveal')).toHaveCount(0);
  await expect(section.locator('#shortcut-revoke-button')).toBeHidden();
  await expect(section.locator('#shortcut-status-label')).toHaveText('No shortcut token yet.');
});

test('switching platforms in a directly opened guide keeps the tabs in place', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/connections/siri/ios');
  const mac = page.locator('#siri-tab-mac');
  await expect(mac).toBeVisible();
  // Let Playwright finish its actionability checks before setting the scroll
  // position. During guide entry it can scroll the tab before pointerdown.
  await mac.click({ trial: true });
  await page.evaluate(() => window.scrollTo({ top: 156, behavior: 'instant' }));
  await mac.click();
  await expect(mac).toHaveAttribute('aria-selected', 'true');
  expect(await page.evaluate(() => window.scrollY)).toBe(156);
  await mac.press('ArrowRight');
  const ios = page.locator('#siri-tab-ios');
  await expect(ios).toBeFocused();
  await expect(ios).toHaveAttribute('aria-selected', 'true');
  await ios.press('End');
  await expect(mac).toBeFocused();
  await expect(mac).toHaveAttribute('aria-selected', 'true');
});

test('iPhone walkthrough chapters open the matching setup steps and stay off the Mac tab', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/connections/siri/ios');
  const panel = page.locator('#siri-steps-panel');
  await expect(panel).toBeVisible();
  const player = panel.locator('[data-walkthrough-player]');
  const example = panel.locator('[data-siri-setup-example]');
  if (!APPLE_SHORTCUT_URL) {
    await expect(player).toHaveCount(0);
    await expect(example).toHaveCount(0);
    await expect(panel.locator('#shortcut-install-link')).toHaveCount(0);
    return;
  }
  await expect(example).toBeVisible();
  const screens = example.locator('img');
  await expect(screens).toHaveCount(2);
  await screens.last().scrollIntoViewIfNeeded();
  for (const screen of await screens.all()) {
    await expect
      .poll(() => screen.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  }
  const [first, second] = await screens.evaluateAll((images) =>
    images.map((image) => image.getBoundingClientRect().top),
  );
  const availableWidth = await example.evaluate((element) => element.clientWidth);
  expect(first !== second).toBe(availableWidth < 460);
  await expect(player.locator('video')).toHaveAttribute('preload', 'none');
  const chapters = player.getByRole('group', { name: 'Video chapters' }).getByRole('button');
  await expect(chapters).toHaveCount(3);
  await chapters.filter({ hasText: 'Rename' }).click();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  await expect(panel.getByText(/tap the three dots/)).toBeVisible();
  await expect(chapters.filter({ hasText: 'Rename' })).toHaveAttribute('aria-current', 'step');
  await chapters.filter({ hasText: 'Try it' }).click();
  await expect(panel.getByText(/Hey Siri, Log a win/)).toBeVisible();
  await expect(chapters.filter({ hasText: 'Try it' })).toHaveAttribute('aria-current', 'step');
  await chapters.first().click();
  await expect(panel.locator('#shortcut-install-link')).toBeVisible();
  await page.locator('#siri-tab-mac').click();
  await expect(player).toHaveCount(0);
  await expect(example).toHaveCount(0);
  await expect(panel.locator('#shortcut-install-link')).toBeVisible();
});

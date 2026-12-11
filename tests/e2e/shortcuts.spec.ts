import { expect, test } from '@playwright/test';
import {
  APPLE_SHORTCUT_ORIGIN,
  APPLE_SHORTCUT_URL,
  DEFAULT_PUBLIC_URL,
} from '../../src/shared/config.js';
import { SHORTCUT_TOKEN_PATTERN } from '../../src/shared/shortcut-api.js';
import { signup } from './support/email-auth.js';

test('Connections creates, regenerates, and revokes an Apple Shortcuts token', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await page.goto('/?month=2026-12');

  // Settings links directly to the dedicated Connections dialog.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await page.locator('#settings-connections-link').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await expect(page.locator('#connections-dialog')).toBeVisible();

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

  // One-click install link appears only when the template matches the configured origin.
  const installLink = section.locator('#shortcut-install-link');
  if (APPLE_SHORTCUT_URL && DEFAULT_PUBLIC_URL === APPLE_SHORTCUT_ORIGIN) {
    await expect(installLink).toHaveAttribute('href', APPLE_SHORTCUT_URL);
  } else {
    await expect(installLink).toHaveCount(0);
  }

  // Setup disclosure exposes the endpoint URL.
  await section.locator('#shortcut-setup-details summary').click();
  await expect(section.locator('#shortcut-endpoint-url')).toContainText('/shortcuts/message');

  // Closing and reopening Connections via top-bar shortcut hides the raw token while keeping Active status.
  await page.locator('#connections-close').click();
  await expect(page.locator('#connections-dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Connections', exact: true }).click();
  await expect(section.locator('#shortcut-token-reveal')).toBeHidden();
  await expect(section.locator('#shortcut-status-label')).toContainText('Active · Created');

  // Regenerating requires inline confirmation; Cancel dismisses it without rotating.
  await section.locator('#shortcut-issue-button').click();
  await expect(section.locator('#shortcut-confirm')).toBeVisible();
  await section.locator('#shortcut-cancel-button').click();
  await expect(section.locator('#shortcut-confirm')).toBeHidden();
  await expect(section.locator('#shortcut-token-reveal')).toBeHidden();

  await section.locator('#shortcut-issue-button').click();
  await section.locator('#shortcut-confirm-button').click();
  await expect(section.locator('#shortcut-token-reveal')).toBeVisible();
  const secondToken = (await section.locator('#shortcut-token-value').textContent())?.trim() ?? '';
  expect(secondToken).toMatch(SHORTCUT_TOKEN_PATTERN);
  expect(secondToken).not.toBe(firstToken);

  // Revoking also requires inline confirmation, then clears the token.
  await section.locator('#shortcut-revoke-button').click();
  await expect(section.locator('#shortcut-confirm')).toBeVisible();
  await section.locator('#shortcut-confirm-button').click();
  await expect(section.locator('#shortcut-token-reveal')).toBeHidden();
  await expect(section.locator('#shortcut-revoke-button')).toBeHidden();
  await expect(section.locator('#shortcut-status-label')).toHaveText('No shortcut token yet.');
});

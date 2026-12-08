import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';

test('Settings downloads activity Markdown and states both notice commitments', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('#data-settings')).toContainText('at least one month');
  await expect(page.locator('#data-settings')).toContainText('inactivity');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Markdown files', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^daymerit-\d{4}-\d{2}-\d{2}\.zip$/);
  const path = await download.path();
  if (!path) {
    throw Error('Missing downloaded archive');
  }
  const files = unzipSync(await readFile(path));
  expect(Object.keys(files)).toContain('scoring-guide.md');
  expect(strFromU8(files['days/2026-12-05.md']!)).toContain('Walk without a phone');
  expect(strFromU8(files['scoring-guide.md']!)).toContain('General instruction');
  await expect(
    page.getByRole('button', { name: 'Download Markdown files', exact: true }),
  ).toBeEnabled();
});

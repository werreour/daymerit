import type { Page } from '@playwright/test';
export async function triggerPassiveRefresh(page: Page, offsetMs = 2500) {
  await page.clock.setFixedTime(new Date(Date.now() + offsetMs));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

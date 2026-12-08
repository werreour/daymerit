import { test, expect } from '@playwright/test';

test('assistant tabs preserve the open step and support keyboard navigation', async ({ page }) => {
  await page.goto('/connect');
  const chatgpt = page.getByRole('tab', { name: 'ChatGPT', exact: true });
  await expect(chatgpt).toHaveAttribute('aria-selected', 'true');
  const steps = page.locator('.guide-step');
  await expect(steps.nth(0)).toHaveAttribute('open', '');
  await steps.nth(1).locator('summary').click();
  await expect(steps.nth(1)).toHaveAttribute('open', '');
  await expect(steps.nth(0)).not.toHaveAttribute('open', '');

  await chatgpt.focus();
  await page.keyboard.press('ArrowRight');
  const grok = page.getByRole('tab', { name: 'Grok', exact: true });
  await expect(grok).toHaveAttribute('aria-selected', 'true');
  await expect(grok).toBeFocused();
  await expect(page).toHaveURL(/agent=grok/);
  await expect(steps.nth(1)).toHaveAttribute('open', '');
  await expect(page.locator('.assistant-open')).toHaveAttribute(
    'href',
    'https://grok.com/connectors',
  );

  await page.keyboard.press('End');
  await expect(page.getByRole('tab', { name: 'Claude', exact: true })).toBeFocused();
  await expect(page).toHaveURL(/agent=claude/);
  await steps.nth(1).locator('summary').click();
  await expect(steps.nth(1)).not.toHaveAttribute('open', '');
  await expect(page.locator('#guide-url')).toHaveValue('http://127.0.0.1:8770/mcp');
});

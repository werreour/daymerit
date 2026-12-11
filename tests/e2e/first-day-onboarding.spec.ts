import { expect, test } from '@playwright/test';
import { signup } from './support/email-auth.js';

test('empty first-day account auto-opens spotlight on first load, steps through highlights, connects a channel, and persists dismissal', async ({
  page,
  request,
}, testInfo) => {
  await signup(page, request, { dismissTour: false });
  await expect(page.locator('#first-day-guide')).toBeVisible();
  await expect(page.locator('#first-day-title')).toHaveText('Nothing logged yet');
  // Spotlight tour auto-opens on first page load at Step 1 (Month & week review).
  await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Month & week review');

  // Default highlight spotlights Month and a week bookmark on the calendar without shifting week bookmark geometry.
  await expect(page.locator('#first-day-highlight-review')).toHaveAttribute('aria-pressed', 'true');
  const monthClasses = (await page.locator('#month-link').getAttribute('class')) ?? '';
  expect(monthClasses.split(/\s+/).length).toBeGreaterThan(2);
  const weekLinks = page.locator('#dates .week-bookmark');
  const highlightedWeek = weekLinks.filter({ hasNotText: '' }).evaluateAll((nodes) => {
    return nodes
      .map((node) => ({
        week: node.getAttribute('data-week'),
        classCount: (node.getAttribute('class') ?? '').trim().split(/\s+/).length,
        rect: node.getBoundingClientRect().toJSON() as {
          x: number;
          y: number;
          width: number;
          height: number;
        },
      }))
      .find((entry) => entry.classCount > 2);
  });
  const highlightedBox = await highlightedWeek;
  expect(highlightedBox).toBeTruthy();
  expect(highlightedBox?.rect.x ?? -1).toBeGreaterThanOrEqual(0);
  expect(highlightedBox?.rect.width ?? 999).toBeLessThan(80);
  expect(highlightedBox?.rect.height ?? 999).toBeLessThan(80);

  // Step through Spotlight Tour with Next (Scoring guide -> Connections -> Done) and keep week geometry stable.
  await page.locator('#first-day-spotlight-next').click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Scoring guide');
  await expect(page.locator('#first-day-highlight-rubric')).toHaveAttribute('aria-pressed', 'true');
  const unhighlightedRect = await page
    .locator(`#dates .week-bookmark[data-week="${highlightedBox?.week ?? ''}"]`)
    .boundingBox();
  expect(unhighlightedRect).toBeTruthy();
  expect(Math.abs((unhighlightedRect?.x ?? 0) - (highlightedBox?.rect.x ?? 0))).toBeLessThan(2);
  expect(
    Math.abs((unhighlightedRect?.width ?? 0) - (highlightedBox?.rect.width ?? 0)),
  ).toBeLessThan(2);

  await page.locator('#first-day-spotlight-next').click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Connections');
  await expect(page.locator('#first-day-highlight-connections')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('#first-day-spotlight-next').click();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();

  // Reloading does not auto-open the spotlight tour a second time for the same account.
  await page.reload();
  await expect(page.locator('#first-day-guide')).toBeVisible();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();

  // Clicking a day cell opens SidePanel, and desktop provides a First day return button back to onboarding.
  await page.locator('#dates [data-date]').first().click();
  await expect(page.locator('#side-panel')).toBeVisible();
  await expect(page.locator('#first-day-guide')).toBeHidden();
  if (testInfo.project.name === 'desktop') {
    await expect(page.locator('#first-day-return')).toBeVisible();
    await page.locator('#first-day-return').click();
  } else {
    await page.locator('#panel-close').click();
  }
  await expect(page.locator('#first-day-guide')).toBeVisible();

  // Switch back to Month & week review and verify preview link opens Month panel cleanly without overlap.
  await page.locator('#first-day-highlight-review').click();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible();
  await page.locator('#first-day-spotlight-card a', { hasText: 'Month' }).click();
  await expect(page.locator('#side-panel')).toBeVisible();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  await expect(page.locator('#first-day-guide')).toBeHidden();
  await expect(page).toHaveURL(/\/month\/\d{4}-\d{2}\/review/);
  await page.goBack();
  await expect(page.locator('#first-day-guide')).toBeVisible();

  // Connect a channel (Apple Shortcuts & Siri) directly from FirstDayGuide and return straight to calendar.
  await page.locator('#first-day-connect-siri').click();
  await expect(page.locator('#assistant-screen')).toBeVisible();
  await expect(page.locator('#assistant-screen button').first()).toContainText('Back to calendar');
  await page.locator('#shortcut-issue-button').click();
  await expect(page.locator('#shortcut-token-reveal')).toBeVisible();
  await page.locator('#assistant-screen button').first().click();

  // Back on calendar (not Connections dialog): FirstDayGuide celebrates connected channel.
  await expect(page.locator('#connections-dialog')).toBeHidden();
  await expect(page.locator('#first-day-guide')).toBeVisible();
  await expect(page.locator('#first-day-connected-banner')).toBeVisible();

  // Dismissing persists across reload for this account.
  await page.locator('#first-day-dismiss').click();
  await expect(page.locator('#first-day-guide')).toBeHidden();
  await page.reload();
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await expect(page.locator('#first-day-guide')).toBeHidden();
});

test('populated account never shows first-day onboarding even on an empty month', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await expect(page.locator('#first-day-guide')).toBeHidden();

  // Navigate to an empty future month: populated account still must not show first-day onboarding.
  await page.locator('#next').click();
  await expect(page.locator('#calendar-month-label')).toContainText('2027');
  await expect(page.locator('#first-day-guide')).toBeHidden();
});

test('disconnecting the last MCP app updates first-day onboarding state on return', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await expect(page.locator('#first-day-guide')).toBeVisible();

  // Simulate an account whose only active channel is an MCP connection.
  let mcpConnected = true;
  await page.route('**/api/profile', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      response,
      json: { ...body, hasMcpConnection: mcpConnected },
    });
  });
  await page.route('**/api/oauth/connections**', async (route) => {
    if (route.request().method() === 'DELETE') {
      mcpConnected = false;
      await route.fulfill({ status: 200, json: { ok: true } });
      return;
    }
    await route.fulfill({
      status: 200,
      json: {
        connections: mcpConnected
          ? [
              {
                id: 'grant-1',
                name: 'ChatGPT',
                scope: 'daymerit:full',
                created_at: 1796900000,
              },
            ]
          : [],
        nextCursor: null,
      },
    });
  });

  await page.reload();
  await expect(page.locator('#first-day-connected-banner')).toBeVisible();

  // Open AI connections from the connected state via Connections hub and disconnect the last app.
  await page.locator('#connections-trigger').click();
  await page.locator('#connect-channel-mcp').click();
  await expect(page.locator('#connection-list')).toContainText('ChatGPT');
  await page.locator('#connection-list button').click();
  await expect(page.locator('#connection-list')).toContainText('No apps connected yet.');

  // Return to calendar and verify the onboarding guide immediately shows connector buttons again.
  await page.locator('#assistant-screen button').first().click();
  await expect(page.locator('#connections-dialog')).toBeVisible();
  await page.locator('#connections-close').click();
  await expect(page.locator('#first-day-connected-banner')).toBeHidden();
  await expect(page.locator('#first-day-connect-mcp')).toBeVisible();
});

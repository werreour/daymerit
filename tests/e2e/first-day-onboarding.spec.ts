import { z } from 'zod';
import { expect, test } from '@playwright/test';
import { completeFirstDayTour, signup } from './support/email-auth.js';

test('empty first-day account auto-opens spotlight on first load, steps through highlights, and hides the guide after connection', async ({
  page,
  request,
}, testInfo) => {
  await signup(page, request, { completeTour: false });
  await expect(page.locator('#first-day-guide')).toBeVisible();
  await expect(page.locator('#first-day-title')).toHaveText('Nothing logged yet');
  // Spotlight tour auto-opens on first page load at Step 1 (Calendar overview).
  await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Calendar overview');

  await expect(page.locator('#first-day-replay')).toHaveAccessibleName('Replay tour');
  await expect(page.locator('#first-day-spotlight-card')).toHaveAccessibleDescription(
    'Choose Month, Week, or Day to explore a calendar with sample activities.',
  );

  await page.mouse.click(8, 8);
  await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  const tour = page.locator('#first-day-spotlight-card');
  await expect(tour.getByRole('button', { name: 'Close' })).toHaveCount(0);
  await expect(page.locator('#first-day-dismiss')).toBeHidden();
  await expect(tour.getByRole('button', { name: 'Next' })).toBeVisible();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible();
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

  if (testInfo.project.name === 'desktop') {
    await expect
      .poll(async () => {
        const card = await page.locator('#first-day-spotlight-card').boundingBox();
        const calendar = await page.locator('#calendar-widget').boundingBox();
        return !!card && !!calendar && card.x >= calendar.x + calendar.width;
      })
      .toBe(true);
  }

  // Step through Spotlight Tour with Next (Scoring guide -> Connections -> Replay tour) and keep week geometry stable.
  await page.locator('#first-day-spotlight-next').click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Scoring guide');
  await expect(tour.getByRole('button', { name: 'Next' })).toBeVisible();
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
  await expect(tour.getByRole('button', { name: 'Done' })).toHaveCount(0);
  await tour.getByRole('button', { name: 'Next' }).click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Replay tour');
  await expect(tour).toContainText('4 / 4');
  await expect(tour.getByRole('button', { name: 'Done' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(tour).toHaveAccessibleDescription(
    /Click the replay icon .* Click it again to start over\./,
  );
  const replay = page.locator('#first-day-replay');
  await expect(replay).toHaveAccessibleName('Close tour');
  await replay.click();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  await expect(replay).toHaveAccessibleName('Replay tour');
  await replay.click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Calendar overview');
  await completeFirstDayTour(page);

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

  // The guide also opens examples without routing to the real calendar.
  await page.locator('#first-day-preview-month').click();
  await expect(page.locator('#first-day-example')).toContainText('480 / 600');
  await page.locator('#first-day-example-return').click();
  await completeFirstDayTour(page);

  await page.locator('#first-day-highlight-review').click();
  await completeFirstDayTour(page);

  // Connect a channel (Apple Shortcuts & Siri) directly from FirstDayGuide and return straight to calendar.
  await page.setViewportSize({ width: 667, height: 375 });
  await page.locator('#first-day-connect-siri').click();
  await expect(page.locator('#assistant-screen')).toBeVisible();
  await expect(page.locator('#assistant-screen button').first()).toContainText('Back to calendar');
  await page.locator('#shortcut-issue-button').click();
  await expect(page.locator('#shortcut-token-reveal')).toBeVisible();
  if (testInfo.project.name === 'mobile') {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
  await page.locator('#assistant-screen button').first().click();

  // The first configured channel ends automatic onboarding.
  await expect(page.locator('#connections-dialog')).toBeHidden();
  await expect(page.locator('#first-day-guide')).toBeHidden();
  await expect(page.locator('#first-day-replay')).toBeHidden();
  await expect(page.locator('#connections-trigger')).toBeFocused();
  await expect(page.locator('#connections-trigger')).toBeInViewport();
  await page.locator('#settings-trigger').click();
  await page.getByRole('button', { name: /^Replay tour/ }).click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Calendar overview');
  await completeFirstDayTour(page);
  await expect(page.locator('#first-day-guide')).toBeHidden();
});

test('all five examples stay in the tour without opening live views or changing data', async ({
  page,
  request,
}) => {
  await signup(page, request, { completeTour: false });
  const tour = page.locator('#first-day-spotlight-card');
  const example = page.locator('#first-day-example');
  const back = page.locator('#first-day-example-return');
  const button = (name: string) => tour.getByRole('button', { name, exact: true });
  const calendarUrl = page.url();
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET' && req.url().includes('/api/')) {
      writes.push(req.url());
    }
  });

  const returnToTour = async (label: string) => {
    await expect(page).toHaveURL(calendarUrl);
    await expect(example.getByRole('link')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(back).toHaveAccessibleName('Back');
    await expect(back).toBeInViewport();
    await back.click();
    await expect(example).toBeHidden();
    await expect(button(label)).toBeFocused();
  };

  await button('Month').click();
  await expect(example).toHaveAccessibleName('Example · Month');
  await expect(page.locator('#dates .date-points')).toHaveCount(30);
  await expect(page.locator('#calendar-widget')).toBeInViewport();
  await expect(example).toContainText('June 2026');
  await expect(example).toContainText('480 / 600');
  await expect(example.locator('h4')).toHaveCount(30);
  await expect(example.locator('.event-row').first()).toContainText('30-minute walk');
  await expect(page.locator('#side-panel')).toBeHidden();
  await expect(example).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await example.locator('.event-row').last().scrollIntoViewIfNeeded();
  await expect(example.locator('.event-row').last()).toBeInViewport();
  await returnToTour('Month');
  await expect(page.locator('#dates .date-points')).toHaveCount(0);

  await button('Week').click();
  // Both Playwright device profiles use en-US, which starts weeks on Sunday.
  await expect(example).toContainText('112 / 140');
  await expect(page.locator('[data-week="2026-06-07"]')).toHaveAttribute('aria-current', 'true');
  await expect(example).toHaveAccessibleDescription(/dashed line/);
  await expect(example.locator('h4')).toHaveCount(7);
  await expect(example.locator('.week-chart')).toBeVisible();
  await returnToTour('Week');

  await button('Day').click();
  await expect(example).toHaveAccessibleDescription(/21 points/);
  await expect(page.locator('[data-date="2026-06-10"]')).toContainText('+21');
  await expect(example.locator('.event-row')).toHaveCount(3);
  await expect(example).toContainText('Morning run');
  await expect(example).toContainText('Focused work');
  await expect(example).toContainText('30-minute walk');
  await returnToTour('Day');
  await button('Next').click();

  await button('Scoring guide').click();
  await expect(example.locator('.rubric-rule')).toHaveCount(2);
  await expect(example).toContainText('30-minute walk');
  await expect(example).toContainText('+5');
  await returnToTour('Scoring guide');
  await button('Next').click();

  await button('Connections').click();
  await expect(example).toContainText('Telegram: Connected');
  await expect(example).toContainText('Apple Shortcuts & Siri');
  await expect(example.getByRole('button')).toHaveCount(0);
  await expect(page.locator('#connections-dialog')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(example).toBeVisible();
  await returnToTour('Connections');
  await button('Next').click();
  const finish = page.locator('#first-day-replay');
  await expect(finish).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button('Back')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button('Connections')).toBeVisible();
  await expect(button('Next')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(finish).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tour).toBeHidden();
  await expect(page.locator('#first-day-replay')).toBeVisible();
  expect(writes).toEqual([]);

  await page.locator('#first-day-replay').click();
  await expect(tour).toBeVisible();
  await expect(example).toBeHidden();
  await expect(button('Next')).toBeVisible();
});

test('the replay button restores a dismissed guide only on an empty unconnected account', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await page.locator('#first-day-dismiss').click();
  await page.reload();
  await expect(page.locator('#first-day-replay')).toBeVisible();
  await expect(page.locator('#first-day-guide')).toBeHidden();
  await page.locator('#first-day-replay').click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Calendar overview');
  await completeFirstDayTour(page);
  await expect(page.locator('#first-day-guide')).toBeVisible();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  await page.reload();
  await expect(page.locator('#first-day-guide')).toBeVisible();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  await page.locator('#first-day-replay').click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Calendar overview');
});

test('populated account never shows first-day onboarding even on an empty month', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.goto('/?month=2026-12');
  await expect(page.locator('#calendar-screen')).toBeVisible();
  await expect(page.locator('#first-day-guide')).toBeHidden();

  await expect(page.locator('#first-day-replay')).toBeHidden();
  await page.locator('#settings-trigger').click();
  await page.getByRole('button', { name: /^Replay tour/ }).click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Calendar overview');
  await expect(page.locator('#first-day-guide')).toBeHidden();
  const next = page.locator('#first-day-spotlight-next');
  await next.click();
  await next.click();
  await next.click();
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Replay tour');
  await expect(page.locator('#first-day-spotlight-description')).toHaveText(
    'Click Done to close the tour. You can replay it in Settings.',
  );
  await expect(page.locator('#first-day-replay')).toBeHidden();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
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
  await expect(page.locator('#calendar-month-label')).toBeVisible();
  await expect(page.locator('#first-day-guide')).toBeHidden();
  await expect(page.locator('#first-day-replay')).toBeHidden();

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
  await expect(page.locator('#first-day-replay')).toBeVisible();
  await expect(page.locator('#first-day-connect-mcp')).toBeVisible();
});

for (const name of ['demo', 'mobile']) {
  test(`preview login ${name} has the expected first-day state`, async ({ page }) => {
    await page.goto('/');
    await page.locator('#auth-email').fill(`${name}@daymerit.test`);
    await page.locator('#auth-password').fill('Daymerit-preview-123');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.locator('#calendar-month-label')).toBeVisible();
    const events = await page.request.get('/api/events');
    expect(events.ok()).toBe(true);
    const { events: activities } = z
      .object({ events: z.array(z.object({ id: z.string() })) })
      .parse(await events.json());
    const firstDay = name === 'mobile';
    expect(activities).toHaveLength(firstDay ? 0 : 20);
    await expect(page.locator('#first-day-replay')).toBeVisible({ visible: firstDay });
    await expect(page.locator('#first-day-spotlight-overlay')).toBeVisible({ visible: firstDay });
  });
}

test('both calendar spotlight targets stay above the German tour card on a short phone', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await signup(page, request, { completeTour: false });
  await page.goto('/?lang=de');
  const card = page.locator('#first-day-spotlight-card');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(card).toBeVisible();
  const rings = page.locator('#first-day-spotlight-overlay svg > rect[rx]');
  await expect(rings).toHaveCount(2);
  await expect
    .poll(async () => {
      const box = await card.boundingBox();
      const bounds = await rings.evaluateAll((nodes) =>
        nodes.map((node) => {
          const { top, bottom } = node.getBoundingClientRect();
          return { top, bottom };
        }),
      );
      return box && bounds.length === 2 && bounds.every((r) => r.top >= 0 && r.bottom < box.y);
    })
    .toBe(true);
});

test('first-day setup opens at the top and restores the tapped row before the return transition', async ({
  page,
  request,
  isMobile,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signup(page, request);
  const opener = page.locator('#first-day-connect-siri');
  await opener.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const top = await page.evaluate(() => window.scrollY);
  expect(top).toBeGreaterThan(0);
  await page.evaluate(() => {
    const root = document.documentElement;
    const watch = () => {
      if (document.body.classList.contains('assistant-active')) {
        root.dataset.enterTop ??= String(window.scrollY);
        if (window.scrollY !== 0) {
          root.dataset.guideJump = String(window.scrollY);
        }
      } else if (
        root.dataset.enterTop !== undefined &&
        document.getElementById('first-day-guide')
      ) {
        root.dataset.returnTop = String(window.scrollY);
        return;
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await opener.click();
  const back = page.getByRole('button', { name: 'Back to calendar' });
  await expect(back).toBeInViewport();
  await expect(page.locator('html')).toHaveAttribute('data-enter-top', '0');
  if (isMobile) {
    // A quick tap must reach the live button even during guide entry.
    const box = await back.boundingBox();
    if (!box) {
      throw Error('Back button is missing.');
    }
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else {
    await back.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    await page.goBack();
  }
  await expect(opener).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-return-top', String(top));
  expect(await page.locator('html').getAttribute('data-guide-jump')).toBeNull();
  await expect(page).toHaveURL('/');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(top);
  await page.evaluate(() => document.activeViewTransition?.finished);
  await page.evaluate(async () => {
    window.scrollTo({ top: 100, behavior: 'instant' });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  await page.goForward();
  await expect(back).toBeInViewport();
  await page.evaluate(() => document.activeViewTransition?.finished);
  await page.evaluate(async () => {
    window.scrollTo({ top: 180, behavior: 'instant' });
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const guideTop = window.scrollY;
    window.addEventListener(
      'popstate',
      () => {
        requestAnimationFrame(() => {
          if (document.body.classList.contains('assistant-active') && window.scrollY !== guideTop) {
            document.documentElement.dataset.snapshotJump = String(window.scrollY);
          }
        });
      },
      { once: true },
    );
  });
  await page.goBack();
  await expect(opener).toBeFocused();
  expect(await page.locator('html').getAttribute('data-snapshot-jump')).toBeNull();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(100);
  expect(await page.evaluate(() => history.scrollRestoration)).toBe('auto');
});

test('a manual tour keeps the spotlight in place until the exit fade finishes', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signup(page, request);
  const chip = page.locator('#first-day-highlight-rubric');
  await chip.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const origin = await page.evaluate(() => window.scrollY);
  await chip.click();
  await page.locator('#tour-preview-rubric').click();
  await page.locator('#first-day-example-return').click();
  await page.locator('#first-day-spotlight-next').click();
  await page.locator('#first-day-spotlight-next').click();
  const replay = page.locator('#first-day-replay');
  await expect(replay).toBeFocused();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeLessThan(origin);
  await replay.click();
  const closing = page.locator('#first-day-spotlight-overlay[data-closing]');
  // Restart during the fade, before the original scroll position has been restored.
  const duringFade = await closing.evaluate(() => {
    document.getElementById('first-day-replay')?.click();
    return window.scrollY;
  });
  expect(duringFade).toBe(before);
  await expect(page.locator('#first-day-spotlight-title')).toHaveText('Calendar overview');
  for (let step = 0; step < 3; step += 1) {
    await page.locator('#first-day-spotlight-next').click();
  }
  await replay.click();
  await closing.waitFor();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(origin);
  await expect(chip).toBeFocused();
  await expect(chip).toBeInViewport();
});

test('Tab during a manual tour exit keeps the new focus', async ({ page, request }) => {
  await signup(page, request);
  const chip = page.locator('#first-day-highlight-rubric');
  await chip.click();
  await page.locator('#first-day-spotlight-next').click();
  await page.locator('#first-day-spotlight-next').click();
  await expect(page.locator('#first-day-replay')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  const next = await page.evaluate(() => document.activeElement?.id);
  expect(next).toBeTruthy();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe(next);
  await expect(chip).not.toBeFocused();
});

test('opening Language as the tour closes keeps the menu in view', async ({ page, request }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await signup(page, request);
  await page.locator('#first-day-highlight-rubric').click();
  await page.locator('#first-day-spotlight-next').click();
  await page.locator('#first-day-spotlight-next').click();
  await page.locator('#first-day-replay').click();
  await page.locator('#calendar-language').click();
  await expect(page.locator('#first-day-spotlight-overlay')).toBeHidden();
  await expect(page.locator('#calendar-language-menu')).toBeInViewport();
});

test('tour taps give one pulse per action and the demo respects reduced motion', async ({
  page,
  request,
  isMobile,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'vibrate', {
      value: () => {
        const root = document.documentElement;
        root.dataset.pulses = String(Number(root.dataset.pulses ?? 0) + 1);
        return true;
      },
    });
  });
  await signup(page, request, { completeTour: false });
  const root = page.locator('html');
  const month = page.locator('#tour-preview-month');
  const count = Number(await root.getAttribute('data-pulses'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (isMobile) {
    await month.tap();
    await expect(root).toHaveAttribute('data-pulses', String(count + 1));
  } else {
    await month.press('Enter');
  }
  await expect(page.locator('#first-day-example')).toHaveCSS('animation-name', 'none');
  await page.locator('#first-day-example-return').press('Enter');
  await expect(month).toBeFocused();
  expect(Number(await root.getAttribute('data-pulses'))).toBe(count + (isMobile ? 1 : 0));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await month.press('Enter');
  await expect(page.locator('#first-day-example')).toHaveCSS('animation-name', 'tour-enter');
});

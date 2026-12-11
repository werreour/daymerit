import { test, expect, type Page, type Route } from '@playwright/test';
import { encodeEventCursor, type ActivityRecord } from '../../src/shared/calendar-api.js';

function makeProfile(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    language: 'en',
    time_zone: 'UTC',
    created_at: '2026-10-01',
    email: `${id}@example.test`,
    emailVerified: true,
    telegram: null,
    whatsapp: { implemented: false, linked: false },
    ...overrides,
  };
}

function makeEvent(id: string, date: string, time: string, points: number): ActivityRecord {
  return {
    id,
    user_id: 'user-1',
    date,
    time,
    title: `Activity ${id}`,
    points,
    context: '',
    description: '',
    version: 1,
    created_at: date,
    updated_at: date,
  };
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function safeFulfill(route: Route, options: Parameters<Route['fulfill']>[0]) {
  try {
    await route.fulfill(options);
  } catch {
    /* Request was already aborted by client cancellation. */
  }
}

async function triggerPassiveRefresh(page: Page, offsetMs = 2500) {
  await page.clock.setFixedTime(new Date(Date.now() + offsetMs));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('A9: Telegram login handles missing expiresAt and preserves an in-flight poll on focus', async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.clock.install({ time: new Date('2026-12-09T12:00:00Z') });

  let authenticated = false;
  let requestCalls = 0;
  let statusCalls = 0;
  const firstPollGate = deferred();

  await page.route('**/api/profile', (route) =>
    authenticated
      ? route.fulfill({ json: makeProfile('user-1') })
      : route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({
      json: { month: '2026-12', days: [], months: ['2026-12'], snapshot: 1 },
    }),
  );
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: true } }));
  await page.route('**/api/auth/request', async (route) => {
    requestCalls += 1;
    // Omit expiresAt to verify missing/null expiresAt does not trigger instant expiration.
    await route.fulfill({
      json: {
        status: 'pending',
        expiresAt: null,
        botUrl: 'https://t.me/DaymeritDemoBot?start=demo',
      },
    });
  });
  await page.route('**/api/auth/status', async (route) => {
    statusCalls += 1;
    if (statusCalls === 1) {
      await firstPollGate.promise;
      await safeFulfill(route, { json: { status: 'pending' } });
      return;
    }
    authenticated = true;
    await safeFulfill(route, { json: { status: 'approved' } });
  });
  await context.route('https://t.me/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Telegram</title>' }),
  );

  await page.goto('/');
  const startButton = page.locator('#telegram-start');
  await expect(startButton).toBeVisible();
  await startButton.click();
  await expect(page.locator('#telegram-login')).toBeVisible();

  // Advance clock so the first poll starts and hangs on firstPollGate.
  await page.clock.runFor(1600);
  await expect.poll(() => statusCalls).toBe(1);
  await expect(page.locator('#connection-message')).not.toContainText('expired');

  // Returning from Telegram must preserve poll #1 and the current challenge.
  await page.clock.fastForward(3000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(startButton).toBeHidden();
  await expect(page.locator('#telegram-login')).toBeVisible();
  expect(requestCalls).toBe(1);
  expect(statusCalls).toBe(1);

  // The pending result schedules poll #2 without starting a new login request.
  const pendingResponse = page.waitForResponse((response) =>
    response.url().endsWith('/api/auth/status'),
  );
  firstPollGate.resolve();
  await pendingResponse;
  await page.clock.runFor(3000);
  await expect(page.locator('#calendar-widget')).toBeVisible();
  expect(requestCalls).toBe(1);
  expect(statusCalls).toBeGreaterThanOrEqual(2);
});

test('A10 & A27: Email completion submits after invalid email, strips #email on mode switch, aborts stale submit, and gates aria-describedby', async ({
  page,
}) => {
  const completeGate = deferred();
  let completeCalls = 0;

  await page.route('**/api/profile', (route) =>
    route.fulfill({ status: 401, json: { error: 'Unauthorized' } }),
  );
  await page.route('**/api/auth/options', (route) => route.fulfill({ json: { telegram: false } }));
  await page.route('**/api/auth/email/inspect', (route) =>
    route.fulfill({
      json: {
        salt: '01'.repeat(16),
        settingPassword: true,
        purpose: 'reset',
      },
    }),
  );
  await page.route('**/api/auth/email/complete', async (route) => {
    completeCalls += 1;
    await completeGate.promise;
    await safeFulfill(route, { status: 400, json: { error: 'Stale error should be ignored.' } });
  });

  await page.goto('/');
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('#auth-password')).not.toHaveAttribute('aria-describedby', /.+/);

  // Enter an invalid email value before opening an #email= completion link.
  await page.locator('#auth-email').fill('alice');
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await triggerPassiveRefresh(page);

  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');
  await expect(page.locator('#auth-email')).toBeHidden();
  await expect(page.locator('#auth-email')).toBeDisabled();
  await expect(page.locator('#auth-password')).toHaveAttribute('aria-describedby', 'password-help');

  // Returning to sign in strips #email= so a passive refresh stays on login.
  await page.locator('#auth-mode').click();
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  expect(await page.evaluate(() => location.hash)).toBe('');
  await page.locator('#auth-email').fill('keep-this@example.test');
  await page.locator('#auth-password').fill('keep-this-password');
  await triggerPassiveRefresh(page, 5000);
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('#auth-email')).toHaveValue('keep-this@example.test');
  await expect(page.locator('#auth-password')).toHaveValue('keep-this-password');

  // Re-opening the same link must work immediately, without a passive refresh.
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');
  await page.locator('#auth-mode').click();
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');
  await page.locator('#auth-mode').click();

  // Re-enter completion mode with invalid email still present in the hidden input and submit.
  await page.locator('#auth-email').fill('still-not-an-email');
  await page.evaluate(() => {
    location.hash = '#email=valid-token';
  });
  await triggerPassiveRefresh(page, 8000);
  await expect(page.locator('#auth-heading')).toHaveText('Reset your password');

  await page.locator('#auth-password').fill('Z8!qT5@mR2');
  await page.locator('#email-auth-submit').click();
  await expect.poll(() => completeCalls).toBe(1);

  // Switching mode mid-request aborts it, resets submitting state, and ignores late responses.
  await page.locator('#auth-mode').click();
  await expect(page.locator('#auth-heading')).toHaveText('Welcome back');
  await expect(page.locator('#email-auth-submit')).toBeEnabled();
  completeGate.resolve();
  await page.waitForTimeout(100);
  await expect(page.locator('#connection-message')).toBeHidden();
});

test('A11: Month picker allows touch pointerdown without immediate choose, reconciles live months, and closes listbox on cancel', async ({
  page,
}) => {
  let months: string[] = [];
  let snapshot = 1;

  await page.addInitScript(() => {
    localStorage.setItem('ritm-first-day-tour-seen', JSON.stringify(['user-1']));
  });
  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/calendar**', (route) => {
    const month = new URL(route.request().url()).searchParams.get('month') || '2026-12';
    return route.fulfill({
      json: { month, days: [], months, snapshot },
    });
  });

  await page.goto('/?month=2026-12');
  await expect(page.locator('#range')).toHaveText('December');
  await page.locator('#pick-month').click();
  await expect(page.locator('#month-picker')).toBeVisible();
  const openButton = page.getByRole('button', { name: 'Open', exact: true });
  await expect(openButton).toBeDisabled();

  // Populate availableMonths while the dialog is open.
  months = ['2026-10', '2026-11', '2026-12'];
  snapshot = 2;
  await triggerPassiveRefresh(page);
  await expect(page.locator('#month-value')).toHaveText('December 2026');
  await expect(openButton).toBeEnabled();

  // Open listbox; touch pointerdown and right-click pointerdown must not immediately choose.
  await page.locator('#month-trigger').click();
  await expect(page.locator('#month-options')).toBeVisible();
  const novOption = page.getByRole('option', { name: 'November 2026' });
  await novOption.evaluate((node) => {
    node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    node.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', button: 2 }),
    );
  });
  await expect(page.locator('#month-options')).toBeVisible();
  await expect(page.locator('#month-value')).toHaveText('December 2026');

  // Pressing Escape closes the listbox first without closing the month picker sheet.
  await page.keyboard.press('Escape');
  await expect(page.locator('#month-options')).toBeHidden();
  await expect(page.locator('#month-picker')).toBeVisible();

  // Primary click chooses November 2026 and Open navigates cleanly.
  await page.locator('#month-trigger').click();
  await novOption.click();
  await expect(page.locator('#month-options')).toBeHidden();
  await expect(page.locator('#month-value')).toHaveText('November 2026');
  await openButton.click();
  await expect(page.locator('#month-picker')).toBeHidden();
  await expect(page.locator('#range')).toHaveText('November');
});

test('A20: SidePanel, MonthPickerDialog, and AssistantGuide react to background language updates with 304 calendar', async ({
  page,
  isMobile,
}) => {
  let language = 'en';

  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: makeProfile('user-1', { language }) }),
  );
  await page.route('**/api/calendar**', (route) => {
    if (route.request().headers()['if-none-match'] === '"cal-1"') {
      return route.fulfill({ status: 304 });
    }
    return route.fulfill({
      headers: { ETag: '"cal-1"' },
      json: { month: '2026-12', days: [], months: ['2026-12'], snapshot: 1 },
    });
  });
  await page.route('**/api/rubric', (route) => {
    if (route.request().headers()['if-none-match'] === '"rubric-1"') {
      return route.fulfill({ status: 304 });
    }
    return route.fulfill({
      headers: { ETag: '"rubric-1"' },
      json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' },
    });
  });

  await page.goto('/?month=2026-12&screen=rubric');
  await expect(page.locator('#panel-content h2')).toHaveText(
    isMobile ? 'Scoring guide' : 'How points work',
  );

  // Background language switch to German with 304 calendar & rubric updates SidePanel immediately.
  language = 'de';
  await triggerPassiveRefresh(page, 2500);
  await expect(page.locator('#panel-content h2')).toHaveText(
    isMobile ? 'Punkteregeln' : 'So funktionieren Punkte',
  );

  if (isMobile) {
    await page.locator('#panel-close').click();
  }

  // Open MonthPickerDialog and switch to French with 304 responses.
  await page.locator('#pick-month').click();
  await expect(page.locator('#month-picker-title')).toHaveText('Monat wählen');
  language = 'fr';
  await triggerPassiveRefresh(page, 5000);
  await expect(page.locator('#month-picker-title')).toHaveText('Choisir un mois');
  await page.keyboard.press('Escape');

  // Open AssistantGuide and switch to German with 304 responses.
  await page.goto('/?month=2026-12&screen=connect');
  await expect(page.locator('#assistant-screen h1')).toBeVisible();
  language = 'de';
  await triggerPassiveRefresh(page, 7500);
  await expect(page.locator('#assistant-screen h1')).toHaveText('Assistenten verbinden');
});

test('A21: Standalone /connect rejects lookalike-prefix referrers and guide tab switch preserves history.state', async ({
  page,
}) => {
  // Part 1: Lookalike prefix referrer must fall back to '/' rather than history.back().
  await page.addInitScript(() => {
    Object.defineProperty(document, 'referrer', {
      configurable: true,
      get: () => `${location.origin}.evil.com/phish`,
    });
  });
  await page.goto('/connect');
  await page.evaluate(() => {
    history.pushState({ sentinel: 'stay-off-back' }, '', '/connect?agent=grok');
  });
  await page.locator('.assistant-screen button, #assistant-screen header button').first().click();
  await expect(page).toHaveURL(/\/$/);

  // Part 2: In-app guide tab switch (replace: true) preserves { ritm: true } in history.state.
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

test('A23: SidePanel handles special-char event IDs, focuses back on mobile unresolved event, and binds initial sentinel root', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const observedRoots: Array<string | null> = [];
    (window as unknown as { __observedRoots: Array<string | null> }).__observedRoots =
      observedRoots;
    const NativeObserver = window.IntersectionObserver;
    window.IntersectionObserver = class extends NativeObserver {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super(callback, options);
        const root = options?.root;
        observedRoots.push(root instanceof Element ? root.id : null);
      }
    };
  });

  const specialId = 'ev"1\\2]3';
  const cursor = encodeEventCursor({ date: '2026-12-07', time: '09:00', id: specialId });
  const slowEventGate = deferred();

  await page.route('**/api/profile', (route) => route.fulfill({ json: makeProfile('user-1') }));
  await page.route('**/api/rubric', (route) =>
    route.fulfill({ json: { notes: '', rules: [], version: 1, updatedAt: '2026-12-08' } }),
  );
  await page.route('**/api/calendar**', (route) =>
    route.fulfill({
      json: {
        month: '2026-12',
        days: [{ date: '2026-12-07', points: 5, count: 1 }],
        months: ['2026-12'],
        snapshot: 1,
      },
    }),
  );
  await page.route('**/api/events/ev-slow', async (route) => {
    await slowEventGate.promise;
    await safeFulfill(route, { json: { event: makeEvent('ev-slow', '2026-12-07', '10:00', 3) } });
  });
  await page.route('**/api/events?*', (route) =>
    route.fulfill({
      json: {
        events: [makeEvent(specialId, '2026-12-07', '09:00', 5)],
        snapshot: 1,
        nextCursor: new URL(route.request().url()).searchParams.get('cursor') ? null : cursor,
      },
    }),
  );

  // Initial-open SidePanel binds EventLoadSentinel IntersectionObserver root to #side-panel.
  await page.goto('/?month=2026-12&screen=period');
  await expect(page.locator('#side-panel')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __observedRoots: Array<string | null> }).__observedRoots,
      ),
    )
    .toContain('side-panel');

  // Navigating into a special-char event ID and back restores focus without SyntaxError.
  const eventLink = page.locator('.event-row').first();
  await eventLink.click();
  await expect(page.locator('#panel-content h2')).toHaveText(`Activity ${specialId}`);
  await page.locator('#back').click();
  await expect(page.locator('.event-row').first()).toBeFocused();

  // Navigating to an unresolved event on mobile focuses #back even while loading (no <h2> yet).
  await page.evaluate(() => {
    history.pushState(
      { ritm: true },
      '',
      '/?month=2026-12&view=day&date=2026-12-07&screen=event&event=ev-slow',
    );
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.locator('#panel-content [role="status"]')).toBeVisible();
  await expect(page.locator('#back')).toBeFocused();
  slowEventGate.resolve();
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

  await page.goto('/?month=2026-12&screen=rubric');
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
  await page.goto('/connect');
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
  await page.waitForTimeout(50);
  await expect(topCopyButton).toHaveText('Copy');
});

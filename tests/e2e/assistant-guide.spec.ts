import { test, expect } from '@playwright/test';
import { z } from 'zod';
import { makeProfile, mockBaseRoutes } from './support/api.js';
import { signup } from './support/email-auth.js';

test('assistant tabs preserve the open step, keyboard navigation, and walkthrough player', async ({
  page,
  isMobile,
}) => {
  let profile = makeProfile({ id: 'guide' });
  await mockBaseRoutes(page, () => profile, {
    onPatchProfile: async (route) => {
      const { language } = z.object({ language: z.string() }).parse(route.request().postDataJSON());
      profile = { ...profile, language };
      await route.fulfill({ json: profile });
    },
  });
  await page.goto('/connections/mcp');
  const chatgpt = page.getByRole('tab', { name: 'ChatGPT', exact: true });
  await expect(chatgpt).toHaveAttribute('aria-selected', 'true');

  const player = page.locator('[data-walkthrough-player="true"]');
  await expect(player).toBeVisible();
  await expect(player.locator('video')).toHaveAttribute('preload', 'none');
  await expect(player.getByRole('button', { name: /Watch walkthrough/i })).toBeVisible();

  // Clicking play downloads as a local blob URL, starts at 10% volume unmuted, and exposes controls.
  await player.getByRole('button', { name: /Watch walkthrough/i }).click();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  const playbackState = await player.locator('video').evaluate((node) => {
    const video = node as HTMLVideoElement;
    return {
      srcScheme: video.currentSrc.split(':')[0],
      volume: Number(video.volume.toFixed(2)),
      muted: video.muted,
    };
  });
  expect(playbackState).toEqual({ srcScheme: 'blob', volume: 0.1, muted: false });

  // Modified shortcuts like Control+f must not trigger fullscreen on the focused player stage.
  const stage = player.getByRole('region', { name: 'ChatGPT setup walkthrough' });
  await stage.evaluate((node) => {
    (window as unknown as { __fullscreenCalls?: number }).__fullscreenCalls = 0;
    const orig = node.requestFullscreen.bind(node);
    node.requestFullscreen = function patchedRequestFullscreen() {
      const win = window as unknown as { __fullscreenCalls: number };
      win.__fullscreenCalls += 1;
      return orig();
    };
  });
  await stage.focus();
  await page.keyboard.press('Control+f');
  const fullscreenState = await page.evaluate(() => ({
    fullscreenElement: document.fullscreenElement,
    calls: (window as unknown as { __fullscreenCalls?: number }).__fullscreenCalls ?? 0,
  }));
  expect(fullscreenState).toEqual({ fullscreenElement: null, calls: 0 });

  // Stage shortcuts must not hijack Space on buttons or ArrowRight on the volume slider.
  const muteButton = player.getByRole('button', { name: 'Mute' });
  await muteButton.focus();
  await page.keyboard.press('Space');
  await expect(player.getByRole('button', { name: 'Unmute' })).toBeVisible();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(player.getByRole('button', { name: 'Mute' })).toBeVisible();

  const volumeSlider = player.getByRole('slider', { name: 'Volume' });
  const volumeVisible = await volumeSlider.isVisible();
  if (volumeVisible) {
    const timeBefore = await player
      .locator('video')
      .evaluate((node) => (node as HTMLVideoElement).currentTime);
    await volumeSlider.focus();
    await page.keyboard.press('ArrowRight');
    const afterVolumeKey = await player.locator('video').evaluate((node) => {
      const video = node as HTMLVideoElement;
      return { volume: Number(video.volume.toFixed(2)), currentTime: video.currentTime };
    });
    expect(afterVolumeKey.volume).toBeGreaterThan(0.1);
    expect(afterVolumeKey.currentTime).toBeLessThan(timeBefore + 3);
  }

  // Theater view opens a modal dialog and closes on Escape, restoring focus to the trigger button.
  const theaterButton = player.getByRole('button', { name: 'Theater view' });
  if (isMobile) {
    await theaterButton.tap();
  } else {
    await theaterButton.click();
  }
  await expect(page.getByRole('dialog', { name: 'ChatGPT setup walkthrough' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'ChatGPT setup walkthrough' })).toHaveCount(0);
  await expect(theaterButton).toBeFocused();

  // Clicking a chapter seeks the local blob video and syncs the matching accordion step.
  const steps = page.locator('.guide-step');
  await expect(steps.nth(0)).toHaveAttribute('open', '');
  await player.getByRole('button', { name: /Paste URL/i }).click();
  await expect(steps.nth(1)).toHaveAttribute('open', '');
  await expect(steps.nth(0)).not.toHaveAttribute('open', '');
  await expect
    .poll(() => player.locator('video').evaluate((node) => (node as HTMLVideoElement).currentTime))
    .toBeGreaterThanOrEqual(5.5);

  await chatgpt.focus();
  await page.keyboard.press('ArrowRight');
  const grok = page.getByRole('tab', { name: 'Grok', exact: true });
  await expect(grok).toHaveAttribute('aria-selected', 'true');
  await expect(grok).toBeFocused();
  await expect(page).toHaveURL(/\/connections\/mcp\/grok/);
  await expect(steps.nth(1)).toHaveAttribute('open', '');
  await expect(page.locator('.assistant-open')).toHaveAttribute(
    'href',
    'https://grok.com/connectors',
  );
  await expect(player).toBeVisible();

  await page.keyboard.press('ArrowRight');
  const claude = page.getByRole('tab', { name: 'Claude', exact: true });
  await expect(claude).toBeFocused();
  await expect(page).toHaveURL(/\/connections\/mcp\/claude/);
  await expect(player).toBeVisible();

  await page.keyboard.press('ArrowRight');
  const agentsTab = page.getByRole('tab', { name: 'Agents', exact: true });
  await expect(agentsTab).toBeFocused();
  await expect(page).toHaveURL(/\/connections\/mcp\/agents/);
  await expect(player).toHaveCount(0);
  await steps.nth(0).locator('summary').click();
  await expect(page.getByText(/Codex, Antigravity \(AGY\), Claude Code/i)).toBeVisible();
  await expect(steps.nth(0).locator('code').nth(0)).toContainText('"type": "http"');
  await expect(steps.nth(0).locator('code').nth(0)).toContainText('http://127.0.0.1:8770/mcp');
  await expect(steps.nth(0).locator('code').nth(1)).toContainText('"serverUrl"');
  await expect(steps.nth(0).locator('code').nth(2)).toContainText('[mcp_servers.daymerit]');

  await steps.nth(1).locator('summary').click();
  await expect(steps.nth(1).locator('code').first()).toContainText('claude mcp add');
  await expect(steps.nth(1).locator('code').nth(1)).toContainText('codex mcp add');

  await steps.nth(2).locator('summary').click();
  await expect(steps.nth(2)).toContainText('/mcp');
  await expect(steps.nth(2)).toContainText('codex mcp login daymerit');

  await agentsTab.focus();
  await page.keyboard.press('End');
  const otherTab = page.getByRole('tab', { name: 'Other', exact: true });
  await expect(otherTab).toBeFocused();
  await expect(page).toHaveURL(/\/connections\/mcp\/other/);
  await expect(player).toHaveCount(0);
  await steps.nth(1).locator('summary').click();
  await expect(page.getByText('Streamable HTTP (Remote MCP)')).toBeVisible();
  await expect(page.locator('#guide-url')).toHaveValue('http://127.0.0.1:8770/mcp');

  // Language selector uses radiogroup semantics, switches UI language live, re-measures tabs, and persists.
  const picker = page.locator('[data-connect-language-picker="true"]');
  await picker.locator('summary').click();
  await expect(picker.getByRole('radiogroup', { name: 'Language' })).toBeVisible();
  await expect(picker.getByRole('radio', { name: 'English' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await picker.getByRole('radio', { name: 'Español' }).click();
  await expect(page.locator('#assistant-screen h1')).toHaveText('Conecta tu asistente');
  await expect(page.getByRole('tab', { name: 'Agentes', exact: true })).toBeVisible();
  const spanishOtherTab = page.getByRole('tab', { name: 'Otros', exact: true });
  await expect(spanishOtherTab).toBeVisible();

  await expect
    .poll(async () => {
      return await page.locator('#assistant-screen [role="tablist"]').evaluate((tablist) => {
        const active = tablist.querySelector<HTMLElement>('[aria-selected="true"]');
        if (!active) {
          return 999;
        }
        const indicatorX = Number.parseFloat(tablist.style.getPropertyValue('--indicator-x'));
        const indicatorWidth = Number.parseFloat(
          tablist.style.getPropertyValue('--indicator-width'),
        );
        return (
          Math.abs(indicatorX - active.offsetLeft) + Math.abs(indicatorWidth - active.offsetWidth)
        );
      });
    })
    .toBeLessThanOrEqual(2);

  await page.reload();
  await expect(page.locator('#assistant-screen h1')).toHaveText('Conecta tu asistente');
  await expect(page.getByRole('tab', { name: 'Otros', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('walkthrough player falls back to muted playback when unmuted autoplay is rejected', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const playDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play');
    const originalPlay: unknown = playDescriptor?.value;
    let blockedOnce = false;
    HTMLMediaElement.prototype.play = function playPatched(this: HTMLMediaElement) {
      if (!this.muted && !blockedOnce) {
        blockedOnce = true;
        return Promise.reject(new DOMException('Autoplay blocked', 'NotAllowedError'));
      }
      if (typeof originalPlay === 'function') {
        return Reflect.apply(originalPlay, this, []) as Promise<void>;
      }
      return Promise.resolve();
    };
  });

  await mockBaseRoutes(page, () => makeProfile({ id: 'guide' }));
  await page.goto('/connections/mcp');
  const player = page.locator('[data-walkthrough-player="true"]');
  await player.getByRole('button', { name: /Watch walkthrough/i }).click();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  await expect(player.getByRole('button', { name: 'Unmute' })).toBeVisible();
  await expect(player.getByRole('alert')).toHaveCount(0);
  const muted = await player.locator('video').evaluate((node) => (node as HTMLVideoElement).muted);
  expect(muted).toBe(true);
});

test('walkthrough player shows status fallback UI when video download fails', async ({
  context,
  page,
}) => {
  await context.route(/\/connect-media\/.*\.mp4$/, (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' }),
  );

  await mockBaseRoutes(page, () => makeProfile({ id: 'guide' }));
  await page.goto('/connections/mcp');
  const player = page.locator('[data-walkthrough-player="true"]');
  const fallback = player.getByRole('status');
  await expect(fallback).toHaveCount(1);
  await expect(fallback).toHaveText('');

  await player.getByRole('button', { name: /Watch walkthrough/i }).click();

  await expect(fallback).toBeVisible();
  await expect(fallback).toContainText('Could not play the video here.');
  const openLink = fallback.getByRole('link', { name: 'Open video' });
  await expect(openLink).toBeVisible();
  await expect(openLink).toHaveAttribute('href', /\/connect-media\/chatgpt-.*\.mp4$/);
});

test('switching tabs mid-download does not leak playback into the next tab', async ({
  context,
  page,
}) => {
  let releaseChatgptDownload!: () => void;
  const chatgptPending = new Promise<void>((resolve) => {
    releaseChatgptDownload = resolve;
  });
  let chatgptDownloadRequested!: () => void;
  const chatgptRequested = new Promise<void>((resolve) => {
    chatgptDownloadRequested = resolve;
  });
  let chatgptDownloadFulfilled!: () => void;
  const chatgptFulfilled = new Promise<void>((resolve) => {
    chatgptDownloadFulfilled = resolve;
  });

  await context.route(/\/connect-media\/chatgpt-.*\.mp4$/, async (route) => {
    chatgptDownloadRequested();
    await chatgptPending;
    const response = await route.fetch();
    await route.fulfill({ response });
    chatgptDownloadFulfilled();
  });

  await mockBaseRoutes(page, () => makeProfile({ id: 'guide' }));
  await page.goto('/connections/mcp');
  const player = page.locator('[data-walkthrough-player="true"]');
  await player.getByRole('button', { name: /Watch walkthrough/i }).click();
  await chatgptRequested;
  await expect(player.getByRole('button', { name: /Loading video/i })).toBeVisible();

  // Switch to Grok while ChatGPT's MP4 download is still in flight.
  await page.getByRole('tab', { name: 'Grok', exact: true }).click();
  await expect(page).toHaveURL(/\/connections\/mcp\/grok/);
  await expect(player.getByRole('button', { name: /Watch walkthrough/i })).toBeVisible();

  // Complete the stale ChatGPT download and confirm Grok remains idle and untouched.
  releaseChatgptDownload();
  await chatgptFulfilled;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(player.getByRole('button', { name: /Watch walkthrough/i })).toBeVisible();
  await expect(player.getByRole('button', { name: 'Pause video' })).toHaveCount(0);
  const grokVideoIdle = await player.locator('video').evaluate((node) => {
    const video = node as HTMLVideoElement;
    return { paused: video.paused, currentSrc: video.currentSrc };
  });
  expect(grokVideoIdle).toEqual({ paused: true, currentSrc: '' });

  // Grok itself still plays cleanly when started.
  await player.getByRole('button', { name: /Watch walkthrough/i }).click();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  const grokSrcScheme = await player
    .locator('video')
    .evaluate((node) => (node as HTMLVideoElement).currentSrc.split(':')[0]);
  expect(grokSrcScheme).toBe('blob');
});

test('stale download completing while another tab plays preserves currentTime and currentSrc on pause/resume', async ({
  context,
  page,
}) => {
  let releaseChatgptDownload!: () => void;
  const chatgptPending = new Promise<void>((resolve) => {
    releaseChatgptDownload = resolve;
  });
  let chatgptDownloadRequested!: () => void;
  const chatgptRequested = new Promise<void>((resolve) => {
    chatgptDownloadRequested = resolve;
  });
  let chatgptDownloadFulfilled!: () => void;
  const chatgptFulfilled = new Promise<void>((resolve) => {
    chatgptDownloadFulfilled = resolve;
  });

  await context.route(/\/connect-media\/chatgpt-.*\.mp4$/, async (route) => {
    chatgptDownloadRequested();
    await chatgptPending;
    const response = await route.fetch();
    await route.fulfill({ response });
    chatgptDownloadFulfilled();
  });

  await mockBaseRoutes(page, () => makeProfile({ id: 'guide' }));
  await page.goto('/connections/mcp');
  const player = page.locator('[data-walkthrough-player="true"]');
  await player.getByRole('button', { name: /Watch walkthrough/i }).click();
  await chatgptRequested;

  // Switch to Grok and jump to chapter 2 (7s) so Grok is actively playing from a non-zero offset.
  await page.getByRole('tab', { name: 'Grok', exact: true }).click();
  await player.getByRole('button', { name: /Paste URL/i }).click();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  await expect
    .poll(() => player.locator('video').evaluate((node) => (node as HTMLVideoElement).currentTime))
    .toBeGreaterThanOrEqual(6.5);
  const initialSrc = await player
    .locator('video')
    .evaluate((node) => (node as HTMLVideoElement).currentSrc);
  expect(initialSrc.startsWith('blob:')).toBe(true);

  // Release the stale ChatGPT download while Grok is playing.
  releaseChatgptDownload();
  await chatgptFulfilled;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

  // Pausing and resuming Grok must keep both currentSrc and currentTime intact.
  await player.getByRole('button', { name: 'Pause video' }).click();
  await expect(player.getByRole('button', { name: 'Play video' })).toBeVisible();
  const pausedState = await player.locator('video').evaluate((node) => {
    const video = node as HTMLVideoElement;
    return { currentSrc: video.currentSrc, currentTime: video.currentTime };
  });
  expect(pausedState.currentSrc).toBe(initialSrc);
  expect(pausedState.currentTime).toBeGreaterThanOrEqual(6.5);

  await player.getByRole('button', { name: 'Play video' }).click();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  const resumedState = await player.locator('video').evaluate((node) => {
    const video = node as HTMLVideoElement;
    return { currentSrc: video.currentSrc, currentTime: video.currentTime };
  });
  expect(resumedState.currentSrc).toBe(initialSrc);
  expect(resumedState.currentTime).toBeGreaterThanOrEqual(pausedState.currentTime - 0.1);
});

test('returning to a tab whose download is still in flight plays cleanly without fallback', async ({
  context,
  page,
}) => {
  let releaseChatgptDownload!: () => void;
  const chatgptPending = new Promise<void>((resolve) => {
    releaseChatgptDownload = resolve;
  });
  let chatgptDownloadRequested!: () => void;
  const chatgptRequested = new Promise<void>((resolve) => {
    chatgptDownloadRequested = resolve;
  });

  await context.route(/\/connect-media\/chatgpt-.*\.mp4$/, async (route) => {
    chatgptDownloadRequested();
    await chatgptPending;
    const response = await route.fetch();
    await route.fulfill({ response });
  });

  await mockBaseRoutes(page, () => makeProfile({ id: 'guide' }));
  await page.goto('/connections/mcp');
  const player = page.locator('[data-walkthrough-player="true"]');
  await player.getByRole('button', { name: /Watch walkthrough/i }).click();
  await chatgptRequested;

  // Unmount WalkthroughPlayer via Agents, then return to ChatGPT and press play before download finishes.
  await page.getByRole('tab', { name: 'Agents', exact: true }).click();
  await expect(player).toHaveCount(0);
  await page.getByRole('tab', { name: 'ChatGPT', exact: true }).click();
  await expect(player).toBeVisible();
  await player.getByRole('button', { name: /Watch walkthrough/i }).click();
  await expect(player.getByRole('button', { name: /Loading video/i })).toBeVisible();

  releaseChatgptDownload();
  await expect(player.getByRole('button', { name: 'Pause video' })).toBeVisible();
  await expect(player.getByRole('status')).toHaveText('');
  const srcScheme = await player
    .locator('video')
    .evaluate((node) => (node as HTMLVideoElement).currentSrc.split(':')[0]);
  expect(srcScheme).toBe('blob');
});

test('in-app connect guide language selector persists to the signed-in profile', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await page.goto('/connections/mcp');

  const picker = page.locator('[data-connect-language-picker="true"]');
  await expect(picker).toBeVisible();
  await picker.locator('summary').click();

  const patchResponse = page.waitForResponse(
    (result) => result.request().method() === 'PATCH' && result.url().endsWith('/api/profile'),
  );
  await picker.getByRole('radio', { name: 'Español' }).click();
  const saved = await patchResponse;
  expect(saved.status()).toBe(200);
  const profile = z.object({ language: z.string() }).parse(await saved.json());
  expect(profile.language).toBe('es');
  await expect(page.locator('#assistant-screen h1')).toHaveText('Conecta tu asistente');

  // Even without localStorage, reloading reads the persisted profile language from the server.
  await page.evaluate(() => window.localStorage.removeItem('ritm-language'));
  await page.reload();
  await expect(page.locator('#assistant-screen h1')).toHaveText('Conecta tu asistente');
});

test('in-app connect guide language failure reverts language and shows an error', async ({
  page,
  request,
}) => {
  await signup(page, request);
  await page.goto('/connections/mcp');

  await page.route('**/api/profile', (route) => {
    if (route.request().method() === 'PATCH') {
      return route.fulfill({ status: 500, json: {} });
    }
    return route.continue();
  });

  const picker = page.locator('[data-connect-language-picker="true"]');
  await expect(picker).toBeVisible();
  await picker.locator('summary').click();
  await picker.getByRole('radio', { name: 'Español' }).click();

  const alert = page.locator('#assistant-screen').getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).toHaveText('Could not save your changes. Please try again.');
  await expect(page.locator('#assistant-screen h1')).toHaveText('Connect your assistant');
  const storedLang = await page.evaluate(() => window.localStorage.getItem('ritm-language'));
  expect(storedLang).toBe('en');
});

test('a direct assistant link waits for sign-in and survives warm navigation until sign-out', async ({
  page,
  request,
}) => {
  const seed = await request.post('/__fixtures/recovery', {
    headers: { 'x-preview-fixture': 'verified' },
  });
  expect(seed.ok()).toBe(true);
  await page.goto('/connections/mcp/claude');
  await expect(page.locator('#assistant-screen')).toBeHidden();
  await page.locator('#auth-email').fill(await seed.text());
  await page.locator('#auth-password').fill('Daymerit-preview-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const claude = page.getByRole('tab', { name: 'Claude', exact: true });
  await expect(claude).toHaveAttribute('aria-selected', 'true');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const warm = await page.reload();
  expect(warm?.fromServiceWorker()).toBe(true);
  await expect(claude).toHaveAttribute('aria-selected', 'true');
  await page.goto('/settings');
  await page.locator('#sign-out').click();
  await expect(page.locator('#auth-email')).toBeVisible();
  await page.goto('/connections/mcp/claude');
  await expect(page.locator('#auth-email')).toBeVisible();
  await expect(claude).toHaveCount(0);
});

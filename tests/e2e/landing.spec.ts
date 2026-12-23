import { deferred } from './support/api.js';
import { INFO, appHref, infoHref } from './support/origins.js';
import { landingCatalogs } from '../../src/site/landing/catalogs.js';
import { DOCS_SITE_URL, SUPPORT_EMAIL } from '../../src/browser/site.js';
import { SOURCE_URL } from '../../src/shared/config.js';
import { test, expect } from './support/origins.js';

test('landing explains the product without account or third-party requests and adapts to the screen', async ({
  page,
}) => {
  const origin = INFO;
  const unexpectedRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/') || url.origin !== origin) {
      unexpectedRequests.push(request.url());
    }
  });
  await page.goto(`${INFO}/`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    landingCatalogs.en['Hero title'],
  );
  await expect(page.locator('main')).toContainText('Telegram');
  await expect(
    page.getByRole('link', { name: landingCatalogs.en['Start using Daymerit'], exact: true }),
  ).toHaveAttribute('href', '#signup');
  await expect(page.locator('[data-signup=email]')).toHaveAttribute(
    'href',
    `${appHref}/?from=info&theme=system&lang=en#signup=email`,
  );
  await expect(
    page.getByRole('link', { name: landingCatalogs.en['Read privacy'], exact: true }),
  ).toHaveAttribute('href', '/privacy');
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(unexpectedRequests).toEqual([]);
  await expect(page.locator('.chair')).toBeVisible();
  expect(
    await page
      .locator('.chair img')
      .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
  ).toBe(true);
});

test('landing serves both font subsets and their licenses locally', async ({ page }) => {
  await page.goto(`${INFO}/`);
  const styles = await page.locator('#landing-styles').textContent();
  for (const family of ['Onest', 'Caveat']) {
    const loaded = await page.evaluate(async (name) => {
      const faces = await document.fonts.load(`600 18px ${name}`, 'A\u0410');
      return faces.map((face) => face.status);
    }, family);
    expect(loaded).toEqual(['loaded', 'loaded']);
    const license = styles?.match(
      new RegExp(
        `${family.toLowerCase()} license: (/landing-media/font-license-[a-f0-9]{16}\\.txt)`,
      ),
    )?.[1];
    expect(license).toBeTruthy();
    const response = await page.request.get(INFO + license!);
    expect(response.ok()).toBe(true);
    const notice = await response.text();
    expect(notice).toContain(`The ${family} Project Authors`);
    expect(notice).toContain('SIL OPEN FONT LICENSE Version 1.1');
  }
});

test('transparent scenes play in view and respect both motion controls', async ({ page }) => {
  const movies: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('.webm')) {
      movies.push(req.url());
    }
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${INFO}/`);
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  await expect(page.locator('[data-actor] video')).toHaveCount(8);
  expect(movies).toEqual([]);
  const chair = page.locator('.chair video');
  await page.locator('#animation').click();
  await expect(page.locator('.chair')).toHaveClass(/live/);
  await expect
    .poll(() => chair.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0);
  expect(movies.some((url) => url.includes('/mug-'))).toBe(false);
  await page.locator('.mug').scrollIntoViewIfNeeded();
  await expect(page.locator('.mug [data-actor]')).toHaveClass(/live/);
  await expect.poll(() => chair.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  await page.locator('#animation').click();
  await expect
    .poll(() =>
      page
        .locator('video')
        .evaluateAll((nodes) =>
          nodes.every((node) => node instanceof HTMLVideoElement && node.paused),
        ),
    )
    .toBe(true);
});

test('the chat, editable guide and reflection are local and keep the original week', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET' || new URL(req.url()).pathname.startsWith('/api/')) {
      requests.push(req.url());
    }
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${INFO}/?lang=en`);
  await page.locator('[data-channel="voice"]').click();
  await expect(page.locator('.invocation')).toHaveCount(2);
  await page.locator('[data-award="5"]').click();
  await expect(page.locator('#voice-confirm')).toContainText('+5');
  await expect(page.locator('#rule-list li').first()).toContainText('+5');
  await page.locator('[data-example="complex"]').click();
  await page.locator('#put-rule').click();
  await expect(page.locator('#rule-list li').first()).toContainText(
    landingCatalogs.en['Guide sample complex'],
  );
  await page.locator('[data-edit]').first().click();
  const entry = 'Practice piano +4 <img src=x>';
  await page.locator('#rule-text').fill(entry);
  await page.locator('#rule-text').dispatchEvent('keydown', { key: 'Enter', keyCode: 229 });
  await expect(page.locator('#rule-text')).toHaveValue(entry);
  await page.locator('#rule-text').press('Enter');
  await expect(page.locator('[data-edit]').first()).toBeFocused();
  await expect(page.locator('#rule-list img')).toHaveCount(0);
  await expect(page.locator('#rule-list li').first()).toContainText(entry);
  await page.locator('[data-remove]').first().click();
  await expect(page.locator('#rule-list li')).toHaveCount(3);
  await page.locator('#restore').click();
  await expect(page.locator('#rule-list li').first()).toContainText(entry);
  await page.locator('[data-edit]').nth(1).click();
  await page.locator('#rule-text').fill('Piano +2');
  await page.locator('[data-remove]').first().click();
  await page.locator('#restore').press('Enter');
  await expect(page.locator('#rule-text')).toBeFocused();
  await expect(page.locator('#rule-text')).toHaveValue('Piano +2');
  await page.locator('#rule-text').press('Enter');
  await page.locator('[data-award="3"]').click();
  await expect(page.locator('#rule-list li').first()).toContainText('+3');
  await expect(page.locator('#rule-list')).toContainText('Piano +2');
  await page.locator('[data-goal="work"]').click();
  await expect(page.locator('#impact')).toContainText('18');
  await page.locator('[data-scale="100"]').click();
  await expect(page.locator('#score')).toHaveText('+25');
  await page.locator('[data-date="3"]').click();
  await expect(page.locator('#events')).toContainText('2:15');
  for (const [goal, expected] of [
    [10, '13'],
    [30, '27'],
    [20, '+3'],
  ] as const) {
    await page.locator(`[data-target="${goal}"]`).click();
    await expect(page.locator('#week-goal')).toContainText(String(goal * 7));
    await expect(page.locator('#answer')).toContainText(expected);
    await expect(page.locator('#week-score')).toHaveText('133');
  }
  expect(requests).toEqual([]);
});

test('the verification answer opens with the keyboard and links to source and self-hosting', async ({
  page,
}) => {
  await page.goto(`${INFO}/?lang=en`);
  const summary = page.getByText(landingCatalogs.en['Inspect question'], { exact: true });
  await expect(summary).toBeVisible();
  await summary.press('Enter');
  const links = page.locator('#faq details[open] a');
  await expect(links.first()).toHaveAttribute('href', SOURCE_URL);
  await expect(links.last()).toHaveAttribute(
    'href',
    new URL('self-hosting/quickstart/', DOCS_SITE_URL).href,
  );
  await summary.press('Space');
  await expect(page.locator('#faq details[open]')).toHaveCount(0);
});

test('English landing content and inline styling are available without JavaScript', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${INFO}/`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      page.getByRole('link', { name: landingCatalogs.en['Get started'], exact: true }),
    ).toBeVisible();
    await expect(page.locator('#landing-styles')).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test('the public site loads without registering an app service worker', async ({ page }) => {
  await page.goto(`${INFO}/`);
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  expect(
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
  ).toBe(0);
  expect((await page.reload())?.fromServiceWorker()).toBe(false);
});
test('GitHub and app links are distinct from the landing links on public app pages', async ({
  page,
}) => {
  await page.goto(`${INFO}/`);
  for (const logo of await page.getByRole('link', { name: 'Daymerit', exact: true }).all()) {
    await expect(logo).toHaveAttribute('href', `${appHref}/?from=info&theme=system&lang=en`);
  }
  await expect(page.getByRole('link', { name: 'GitHub', exact: true })).toHaveAttribute(
    'href',
    SOURCE_URL,
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${infoHref}/`);
  await expect(page.getByRole('link', { name: 'Documentation', exact: true })).toHaveAttribute(
    'href',
    DOCS_SITE_URL,
  );
  await expect(page.getByRole('link', { name: 'Support', exact: true })).toHaveAttribute(
    'href',
    `mailto:${SUPPORT_EMAIL}`,
  );
  for (const route of ['/', `${INFO}/terms`, `${INFO}/privacy`]) {
    await page.goto(route);
    await page.getByRole('link', { name: 'About Daymerit', exact: true }).click();
    await expect(page).toHaveURL((url) => url.origin === INFO && url.pathname === '/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('the mobile timeline marker follows the selected year even after reversing direction', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${INFO}/?lang=ru`);
  const picker = page.locator('.era-pick');
  await expect(picker).toBeVisible();
  await page.locator('.years').evaluate((strip) => {
    const group = document.querySelector('.era-pick');
    const first = group?.querySelector('button');
    const last = group?.querySelector('button:last-child');
    if (!group || !first || !last) {
      throw Error('Missing timeline controls');
    }
    strip.addEventListener('scroll', () => {
      const progress = strip.scrollLeft / (strip.scrollWidth - strip.clientWidth);
      const start = first.getBoundingClientRect().left;
      const end = last.getBoundingClientRect().left;
      const expected = start + progress * (end - start);
      const marker = getComputedStyle(group, '::before');
      const actual =
        group.getBoundingClientRect().left + new DOMMatrixReadOnly(marker.transform).m41;
      if (Math.abs(actual - expected) > 2) {
        group.setAttribute('data-out-of-sync', 'true');
      }
    });
  });
  for (const index of [1, 2, 0]) {
    const tab = picker.locator(`[data-era="${index}"]`);
    await tab.click();
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() =>
        tab.evaluate((element: HTMLButtonElement) => {
          const group = element.parentElement;
          if (!group) {
            throw Error('Missing year picker');
          }
          const marker = getComputedStyle(group, '::before');
          const center = new DOMMatrixReadOnly(marker.transform).m41 + parseFloat(marker.width) / 2;
          return Math.abs(center - element.offsetLeft - element.offsetWidth / 2);
        }),
      )
      .toBeLessThan(1.5);
    await expect(page.locator('.era').nth(index)).toBeInViewport();
    await expect(picker).not.toHaveAttribute('data-out-of-sync', 'true');
  }
});

test('both signup anchors reach the same section before and after lazy media arrive', async ({
  page,
}) => {
  const gate = deferred();
  await page.route('**/landing-media/flight-*.webp', async (route) => {
    await gate.promise;
    await route.continue();
  });
  const signup = page.locator('#signup');
  const top = () => signup.evaluate((element) => Math.abs(element.getBoundingClientRect().top));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(`${INFO}/?lang=pt`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).not.toHaveAttribute('data-booting');
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'smooth');
  try {
    await page.locator('[data-action=hero]').click();
    await expect.poll(top).toBeLessThan(2);
    await expect(page.locator('[data-signup=whatsapp]')).toBeInViewport();
  } finally {
    gate.resolve();
  }
  await signup.locator('img').evaluate((photo: HTMLImageElement) => photo.decode());
  expect(await top()).toBeLessThan(2);
  await page.locator('[data-action=bottom]').click();
  await expect.poll(top).toBeLessThan(2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveCSS('scroll-behavior', 'auto');
});

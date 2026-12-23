import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { describe, test } from 'vitest';
import {
  cacheKey,
  localDestination,
  PUBLIC_SHELL_FILES,
} from '../../src/sw/shared/cache-policy.js';
import { formatRouteHref } from '../../src/client/calendar/route-url.js';
import { calendarDate } from '../../src/client/calendar/model.js';
import { matchAppPath } from '../../src/shared/app-routes.js';
import { landingMedia, signupIllustration } from '../../src/shared/landing-media.js';

const origin = 'https://daymerit.test';

describe('service worker cache policy', () => {
  test('never caches private, auth, API, service worker, or tokenized URLs', () => {
    for (const path of [
      '/api/profile',
      '/oauth/authorize',
      '/.well-known/oauth-authorization-server',
      '/mcp',
      '/shortcuts/message',
      '/webhook',
      '/version.json',
      '/sw.js',
      '/sw-update.html',
      '/sw-update.js',
      '/unknown',
      '/?reset-sw=1',
      '/?oauth=secret',
      '/?email=secret',
      '/#email=secret',
      '/#change=private',
    ]) {
      assert.equal(cacheKey(new URL(path, origin), true), null, path);
      assert.equal(cacheKey(new URL(path, origin), false), null, path);
    }
  });

  test('maps canonical navigation pages and strips unsafe query params', () => {
    assert.equal(cacheKey(new URL('/?month=2026-12', origin), true), '/index.html');
    assert.equal(cacheKey(new URL('/connections/mcp/grok', origin), true), '/index.html');
    for (const path of ['/connect', '/connect.html', '/connect-page.js']) {
      assert.equal(cacheKey(new URL(path, origin), true), null);
      assert.equal(cacheKey(new URL(path, origin), false), null);
    }
    for (const path of [
      '/landing',
      '/landing.html',
      '/landing.js',
      '/terms',
      '/privacy',
      '/terms.html',
      '/privacy.html',
    ]) {
      assert.equal(cacheKey(new URL(path, origin), true), null);
      assert.equal(cacheKey(new URL(path, origin), false), null);
    }
    assert.equal(
      cacheKey(new URL('/connect-media/chatgpt-0123456789abcdef.mp4', origin), false),
      '/connect-media/chatgpt-0123456789abcdef.mp4',
    );
    assert.equal(
      cacheKey(new URL('/connect-media/chatgpt-poster-0123456789abcdef.webp', origin), false),
      '/connect-media/chatgpt-poster-0123456789abcdef.webp',
    );
    assert.equal(
      cacheKey(new URL('/connect-media/chatgpt-poster-0123456789abcdef.png', origin), false),
      '/connect-media/chatgpt-poster-0123456789abcdef.png',
    );
    assert.equal(
      cacheKey(new URL('/connect-media/chatgpt-0123456789abcdef.mp4?email=private', origin), false),
      null,
    );
    assert.equal(
      PUBLIC_SHELL_FILES.some((path) => path.startsWith('/connect-media/')),
      false,
      'Connect walkthrough media is lazy, not a startup precache',
    );
  });

  test('landing scenes match the published media directory', () => {
    const files = readdirSync('public/landing-media').map((name) => `/landing-media/${name}`);
    const scenes = Object.values(landingMedia).flatMap(({ poster, source }) => [poster, source]);
    assert.equal(cacheKey(new URL(signupIllustration, origin), false), null);
    assert.deepEqual(new Set([...scenes, signupIllustration]), new Set(files));
  });

  test('landing clips and fonts are outside the app cache', () => {
    for (const { source, poster } of Object.values(landingMedia)) {
      assert.equal(cacheKey(new URL(poster, origin), false), null);
      assert.equal(cacheKey(new URL(source, origin), false), null);
      assert.equal(PUBLIC_SHELL_FILES.includes(source), false);
      assert.equal(cacheKey(new URL(`${source}?lang=en`, origin), false), null);
    }
    const font = '/landing-media/onest-latin-0123456789abcdef.woff2';
    assert.equal(cacheKey(new URL(font, origin), false), null);
    assert.equal(cacheKey(new URL(`${font}?token=private`, origin), false), null);
    for (const path of [
      '/landing-media/clip.webm',
      '/landing-media/font.woff2',
      '/landing-media/other-0123456789abcdef.txt',
      '/api/landing-media/clip-0123456789abcdef.webm',
    ]) {
      assert.equal(cacheKey(new URL(path, origin), false), null);
    }
  });

  test('caches static and lazy dictionary bundles without queries and excludes dictionaries from startup', () => {
    assert.equal(cacheKey(new URL('/app.js', origin), false), '/app.js');
    assert.equal(cacheKey(new URL('/app.js?token=private', origin), false), null);
    assert.equal(
      cacheKey(new URL('/password-strength-0123456789abcdef.js', origin), false),
      '/password-strength-0123456789abcdef.js',
    );
    assert.equal(
      cacheKey(new URL('/password-strength-0123456789abcdef.js?token=private', origin), false),
      null,
    );
    assert.equal(
      PUBLIC_SHELL_FILES.some((path) => path.includes('password-strength')),
      false,
      'Dictionaries are lazy, not startup downloads',
    );
  });

  test('maps all SPA path routes to the single cached /index.html shell and rejects unknown paths', () => {
    for (const spaPath of [
      '/',
      '/month/2026-12',
      '/month/2026-12/review',
      '/day/2026-12-10',
      '/week/2026-12-07',
      '/week/2026-12-07/day/2026-12-10',
      '/day/2026-12-10/event/ev-123',
      '/event/ev-123',
      '/rubric',
      '/settings',
      '/connections',
      '/connections/messengers',
      '/connections/siri',
      '/connections/siri/mac',
      '/connections/mcp',
      '/connections/mcp/grok',
    ]) {
      assert.equal(cacheKey(new URL(spaPath, origin), true), '/index.html', spaPath);
      assert.equal(cacheKey(new URL(`${spaPath}?email=secret`, origin), true), null, spaPath);
      assert.equal(cacheKey(new URL(spaPath, origin), false), null, spaPath);
    }
    for (const invalid of ['/day/not-a-date', '/month/2026-99', '/connections/unknown', '/foo']) {
      assert.equal(cacheKey(new URL(invalid, origin), true), null, invalid);
    }
    assert.equal(
      PUBLIC_SHELL_FILES.filter((entry) => entry.endsWith('.html')).length,
      1,
      'Startup precache keeps only the single app shell, never per-route HTML',
    );

    const longColonId = `a${':'.repeat(86)}`;
    const encodedHref = formatRouteHref({
      view: 'month',
      anchor: calendarDate(2026, 11, 10),
      screen: 'event',
      eventId: longColonId,
    });
    const matched = matchAppPath(new URL(encodedHref, origin).pathname);
    assert.equal(matched?.kind, 'event');
    assert.equal(matched?.eventId, longColonId);
    assert.equal(cacheKey(new URL(encodedHref, origin), true), '/index.html');
  });

  test('localDestination blocks external or dot-segment redirects while preserving safe hashes', () => {
    for (const value of ['//evil.test', '/\\evil.test', 'https://evil.test', '/\n/evil.test']) {
      assert.equal(localDestination(value), '/');
    }
    assert.equal(localDestination('/?reset-sw=1#day/2026-12-07'), '/#day/2026-12-07');
    for (const value of ['/a/..//evil.com/b/..//attacker.com', '/\\evil.com', '/a/..\\evil.com']) {
      assert.equal(localDestination(value), '/', value);
    }
    for (const removed of [
      '/landing',
      '/terms',
      '/privacy',
      '/connect',
      '/sw-update.html',
      '/api/profile',
    ]) {
      assert.equal(localDestination(removed), '/');
    }
    assert.equal(localDestination('/connections/mcp/claude'), '/connections/mcp/claude');
    assert.equal(localDestination('/#email=verification-token'), '/#email=verification-token');
  });
});

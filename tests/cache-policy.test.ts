import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { cacheKey, localDestination, STARTUP } from '../src/sw/shared/cache-policy.js';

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
    ]) {
      assert.equal(cacheKey(new URL(path, origin), true), null, path);
      assert.equal(cacheKey(new URL(path, origin), false), null, path);
    }
  });

  test('maps canonical navigation pages and strips unsafe query params', () => {
    assert.equal(cacheKey(new URL('/?month=2026-12', origin), true), '/index.html');
    assert.equal(cacheKey(new URL('/connect', origin), true), '/connect.html');
    assert.equal(cacheKey(new URL('/landing', origin), true), '/landing.html');
    assert.equal(cacheKey(new URL('/landing.js', origin), false), '/landing.js');
    assert.equal(
      cacheKey(new URL('/landing-media/week-0123456789abcdef.mp4', origin), false),
      '/landing-media/week-0123456789abcdef.mp4',
    );
    assert.equal(
      cacheKey(new URL('/landing-media/week-0123456789abcdef.mp4?email=private', origin), false),
      null,
    );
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
      STARTUP.some((path) => path.startsWith('/connect-media/')),
      false,
      'Connect walkthrough media is lazy, not a startup precache',
    );
    for (const name of ['terms', 'privacy']) {
      assert.equal(cacheKey(new URL(`/${name}`, origin), true), `/${name}.html`);
      assert.equal(cacheKey(new URL(`/${name}.html`, origin), true), `/${name}.html`);
      assert.equal(cacheKey(new URL(`/${name}?email=secret`, origin), true), null);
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
      STARTUP.some((path) => path.includes('password-strength')),
      false,
      'Dictionaries are lazy, not startup downloads',
    );
  });

  test('localDestination blocks external or dot-segment redirects while preserving safe hashes', () => {
    for (const value of ['//evil.test', '/\\evil.test', 'https://evil.test', '/\n/evil.test']) {
      assert.equal(localDestination(value), '/');
    }
    assert.equal(localDestination('/?reset-sw=1#day/2026-12-07'), '/#day/2026-12-07');
    for (const value of ['/a/..//evil.com/b/..//attacker.com', '/\\evil.com', '/a/..\\evil.com']) {
      assert.equal(localDestination(value), '/', value);
    }
    assert.equal(localDestination('/#email=verification-token'), '/#email=verification-token');
  });
});

import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { cacheKey, isShellPage } from '../../src/sw/shared/cache-policy.js';

const ORIGIN = 'https://daymerit.test';
describe('R1: SW shell page recovery vs private cache exclusions', () => {
  test('isShellPage accepts canonical and HTML shell paths for private/recovery queries while cacheKey rejects them', () => {
    for (const rawUrl of [
      '/?oauth=consent-payload',
      '/?reset-sw=1',
      '/?email=challenge-token',
      '/?__dm_bust=12345',
      '/#email=challenge-token',
      '/index.html?oauth=consent-payload',
      '/connections/mcp?reset-sw=1',
      '/connections/mcp/claude?__dm_bust=1',
      '/settings?email=tok',
      '/rubric?oauth=tok',
    ]) {
      const url = new URL(rawUrl, ORIGIN);
      assert.equal(isShellPage(url.pathname), true, `Expected shell page: ${rawUrl}`);
      assert.equal(cacheKey(url, true), null, `Navigation must not cache: ${rawUrl}`);
      assert.equal(cacheKey(url, false), null, `Asset fetch must not cache: ${rawUrl}`);
    }
  });

  test('isShellPage rejects update page, API, OAuth, MCP, webhook, unknown, and prototype paths', () => {
    for (const path of [
      '/sw-update.html',
      '/sw.js',
      '/app.js',
      '/api/profile',
      '/oauth/authorize',
      '/mcp',
      '/webhook',
      '/unknown',
      'toString',
      'constructor',
      '__proto__',
    ]) {
      assert.equal(isShellPage(path), false, `Expected non-shell path: ${path}`);
      if (path.startsWith('/') && path !== '/app.js') {
        assert.equal(cacheKey(new URL(path, ORIGIN), true), null, path);
        assert.equal(cacheKey(new URL(path, ORIGIN), false), null, path);
      }
    }
  });
});

import assert from 'node:assert/strict';
import { test } from 'vitest';
import site from '../../src/site/worker.js';
import type { SiteMetric } from '../../src/shared/site-metrics.js';

test('site records only a referral origin or validated campaign receipt and rejects foreign writes', async () => {
  const calls: SiteMetric[] = [];
  let allowed = true;
  const env = {
    RL_SITE_METRICS: { limit: async () => ({ success: allowed }) },
    METRICS: {
      async record(_ip: string | null, metric: SiteMetric) {
        calls.push(metric);
      },
    },
    ASSETS: { fetch: () => new Response('static') },
  };
  const origin = 'https://info.example.test';
  const headers = {
    Cookie: 'private=synthetic',
    Referer: 'https://example.test/secret?code=private',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Site': 'cross-site',
  };
  for (const path of ['/', '/?from=app', '/terms', '/privacy']) {
    await site.fetch(new Request(origin + path, { headers }), env);
  }
  assert.deepEqual(calls, [{ kind: 'arrival', referrer: 'https://example.test' }]);
  const visit = { tag: 'news', visit: crypto.randomUUID() };
  const write = async (source: string, body: string) =>
    site.fetch(
      new Request(`${origin}/api/visit`, {
        method: 'POST',
        headers: { ...headers, Origin: source, 'Content-Type': 'application/json' },
        body,
      }),
      env,
    );
  const data = JSON.stringify({ ...visit, secret: 'private' });
  assert.equal((await write('https://example.test', data)).status, 403);
  assert.equal((await write(origin, '{}')).status, 400);
  assert.equal((await write(origin, 'x'.repeat(1025))).status, 413);
  assert.equal((await write(origin, data)).status, 204);
  assert.deepEqual(calls.slice(1), [{ kind: 'campaign', visit }]);
  allowed = false;
  assert.equal((await write(origin, data)).status, 204);
  assert.equal(await (await site.fetch(new Request(origin, { headers }), env)).text(), 'static');
  assert.equal(calls.length, 2);
  const unsupported = await site.fetch(new Request(`${origin}/api/visit`), env);
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get('Allow'), 'POST');
  assert.equal(unsupported.headers.get('Cache-Control'), 'no-store');
});

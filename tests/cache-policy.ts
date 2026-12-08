import assert from 'node:assert/strict';
import { cacheKey, localDestination, STARTUP } from '../src/shared/cache-policy.js';
const origin = 'https://daymerit.test';
for (const path of [
  '/api/profile',
  '/oauth/authorize',
  '/.well-known/oauth-authorization-server',
  '/mcp',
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
assert.equal(cacheKey(new URL('/?month=2026-12', origin), true), '/index.html');
assert.equal(cacheKey(new URL('/connect', origin), true), '/connect.html');
for (const name of ['terms', 'privacy']) {
  assert.equal(cacheKey(new URL('/' + name, origin), true), '/' + name + '.html');
  assert.equal(cacheKey(new URL('/' + name + '.html', origin), true), '/' + name + '.html');
  assert.equal(cacheKey(new URL('/' + name + '?email=secret', origin), true), null);
}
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
for (const value of ['//evil.test', '/\\evil.test', 'https://evil.test', '/\n/evil.test'])
  assert.equal(localDestination(value), '/');
assert.equal(localDestination('/?reset-sw=1#day/2026-12-07'), '/#day/2026-12-07');
console.log('Cache privacy policy passed');

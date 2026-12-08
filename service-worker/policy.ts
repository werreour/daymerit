import { PUBLIC_ASSETS } from '../app-assets.js';
// Only immutable, public build output belongs in Cache Storage.
export const CACHE_PREFIX = 'daymerit-shell-';
export const STARTUP = [
  '/index.html',
  '/connect.html',
  '/terms.html',
  '/privacy.html',
  '/app.js',
  '/connect-page.js',
  '/styles.css',
  ...PUBLIC_ASSETS,
];
export const optionalAsset = (path: string) => /^\/password-strength-[a-f0-9]{16}\.js$/.test(path);
export function cacheKey(url: URL, navigation: boolean): string | null {
  if (
    new URLSearchParams(url.hash.slice(1)).has('email') ||
    url.searchParams.has('reset-sw') ||
    url.searchParams.has('__dm_bust') ||
    url.searchParams.has('oauth') ||
    url.searchParams.has('email')
  )
    return null;
  if (navigation) {
    if (url.pathname === '/' || url.pathname === '/index.html') return '/index.html';
    if (url.pathname === '/connect' || url.pathname === '/connect.html') return '/connect.html';
    if (url.pathname === '/terms' || url.pathname === '/terms.html') return '/terms.html';
    if (url.pathname === '/privacy' || url.pathname === '/privacy.html') return '/privacy.html';
    return null;
  }
  return !url.search &&
    (STARTUP.includes(url.pathname) || optionalAsset(url.pathname)) &&
    !url.pathname.endsWith('.html')
    ? url.pathname
    : null;
}
export function localDestination(value: string | null): string {
  if (!value || !/^\/(?![/\\])/.test(value) || /[\r\n]/.test(value)) return '/';
  const parsed = new URL(value, 'https://daymerit.invalid');
  if (parsed.origin !== 'https://daymerit.invalid') return '/';
  parsed.searchParams.delete('reset-sw');
  parsed.searchParams.delete('__dm_bust');
  return parsed.pathname + parsed.search + parsed.hash;
}

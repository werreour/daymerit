import { isAppShellRoute } from '../../shared/app-routes.js';
import { PUBLIC_ASSETS } from '../../shared/assets.js';
// Only immutable, public build output belongs in Cache Storage.
export const CACHE_PREFIX = 'daymerit-shell-';
export const RESET_CACHE = 'daymerit-reset-pending';
export const RESET_KEY = '/shell-reset';
export const SHELL_UPDATE_LOCK = 'daymerit-shell-update';
export const SHELL_RESET_LOCK = 'daymerit-shell-reset';
export const SHELL_RECOVER = 'daymerit:shell-recover';
export function privateFragment(url: URL) {
  const fragment = new URLSearchParams(url.hash.slice(1));
  return fragment.has('email') || fragment.has('change');
}
export const SHELL_STATUS = 'daymerit:shell-status';
export const CANONICAL_PAGES: Readonly<Record<string, string>> = {
  '/': '/index.html',
};
const PAGE_SOURCES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(CANONICAL_PAGES).map(([canonical, html]) => [html, canonical]),
);
export const PUBLIC_SHELL_FILES = [
  ...Object.values(CANONICAL_PAGES),
  '/theme.js',
  '/app.js',
  ...PUBLIC_ASSETS,
];
export function canonicalPagePath(htmlPath: string): string | undefined {
  return Object.hasOwn(PAGE_SOURCES, htmlPath) ? PAGE_SOURCES[htmlPath] : undefined;
}
export function isShellPage(pathname: string): boolean {
  return (
    Object.hasOwn(CANONICAL_PAGES, pathname) ||
    Object.hasOwn(PAGE_SOURCES, pathname) ||
    isAppShellRoute(pathname)
  );
}
export const optionalAsset = (path: string) =>
  /^\/password-strength-[a-f0-9]{16}\.js$/.test(path) ||
  /^\/connect-media\/[a-z-]+-[a-f0-9]{16}\.(png|webp|mp4)$/.test(path);
export function cacheKey(url: URL, navigation: boolean): string | null {
  if (
    // Fetch events omit fragments. Window callers can supply a complete URL.
    privateFragment(url) ||
    url.searchParams.has('reset-sw') ||
    url.searchParams.has('__dm_bust') ||
    url.searchParams.has('oauth') ||
    url.searchParams.has('email')
  ) {
    return null;
  }
  if (navigation) {
    if (Object.hasOwn(CANONICAL_PAGES, url.pathname)) {
      return CANONICAL_PAGES[url.pathname] ?? null;
    }
    if (Object.hasOwn(PAGE_SOURCES, url.pathname)) {
      return url.pathname;
    }
    return isAppShellRoute(url.pathname) ? '/index.html' : null;
  }
  return !url.search &&
    (PUBLIC_SHELL_FILES.includes(url.pathname) || optionalAsset(url.pathname)) &&
    !url.pathname.endsWith('.html')
    ? url.pathname
    : null;
}
export function localDestination(value: string | null): string {
  if (!value || !/^\/(?![/\\])/.test(value) || /[\\\r\n]/.test(value)) {
    return '/';
  }
  let parsed: URL;
  try {
    parsed = new URL(value, 'https://daymerit.invalid');
  } catch {
    return '/';
  }
  // A stale worker can request recovery for a page the current app no longer owns.
  if (
    !isShellPage(parsed.pathname) ||
    parsed.origin !== 'https://daymerit.invalid' ||
    !/^\/(?![/\\])/.test(parsed.pathname)
  ) {
    return '/';
  }
  parsed.searchParams.delete('reset-sw');
  parsed.searchParams.delete('__dm_bust');
  return parsed.pathname + parsed.search + parsed.hash;
}

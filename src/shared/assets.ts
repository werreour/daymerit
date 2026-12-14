// Public icons are part of the same versioned hard cache as the app shell.
export const PUBLIC_ASSETS = [
  '/favicon.ico',
  '/favicon.svg',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/favicon-48x48.png',
  '/apple-touch-icon.png',
  '/android-chrome-192x192.png',
  '/android-chrome-512x512.png',
  '/site.webmanifest',
];
export function faviconLinks(page: 'shell' | 'standalone' = 'shell') {
  const query = page === 'standalone' ? '?standalone' : '';
  return `
<link rel="icon" href="/favicon.ico${query}" sizes="any">
<link rel="icon" href="/favicon-16x16.png${query}" type="image/png" sizes="16x16">
<link rel="icon" href="/favicon-32x32.png${query}" type="image/png" sizes="32x32">
<link rel="icon" href="/favicon-48x48.png${query}" type="image/png" sizes="48x48">
<link rel="icon" href="/favicon.svg${query}" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png${query}" sizes="180x180">
<link rel="manifest" href="/site.webmanifest${query}">`;
}

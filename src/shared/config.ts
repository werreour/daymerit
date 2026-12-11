export const BRAND = 'Daymerit';
export const ACCOUNT_PRECONDITION_HEADER = 'If-Daymerit-Account';
export const DEFAULT_PUBLIC_URL = 'https://daymerit.io';
export const SOURCE_URL = 'https://github.com/werreour/daymerit';
export const APPLE_SHORTCUT_URL =
  'https://www.icloud.com/shortcuts/4ca810a0b59742cdae13f005011fc5c5';
export const APPLE_SHORTCUT_ORIGIN = 'https://daymerit.io';
export function publicOrigin(value?: string): string {
  const url = new URL(value || DEFAULT_PUBLIC_URL);
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
  ) {
    throw new Error('Public URL must use HTTPS.');
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Public URL must be an origin.');
  }
  return url.origin;
}

export function telegramAuthUrl(username: string, challenge: string): string {
  const url = new URL(`https://t.me/${username.replace(/^@/, '')}`);
  url.searchParams.set('start', `auth_${challenge}`);
  return url.href;
}

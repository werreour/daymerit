export const ACCOUNT_PRECONDITION_HEADER = 'If-Daymerit-Account';
export const DEFAULT_PUBLIC_URL = 'http://127.0.0.1:8766';
export const DEFAULT_INFO_URL = 'http://127.0.0.1:8768';
export function infoOrigin(app: string, configured?: string) {
  const base = new URL(app);
  const info = publicOrigin(
    configured || (base.protocol === 'https:' ? `https://info.${base.hostname}` : DEFAULT_INFO_URL),
  );
  if (info === base.origin || new URL(info).protocol !== base.protocol) {
    throw Error('Use a distinct public information origin with the same protocol as the app.');
  }
  return info;
}
export const DEFAULT_DOCS_SITE_URL = 'https://docs.daymerit.io';
export const LOCAL_SUPPORT_EMAIL = 'support@example.test';
export const SOURCE_URL = 'https://github.com/werreour/daymerit';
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

import { signal } from '@preact/signals';
import { INFO_ORIGIN } from '../browser/site.js';
import { activeTheme } from '../browser/theme/theme.js';
import { getLanguage } from './i18n/register.js';

const theme = signal(typeof document === 'undefined' ? 'system' : activeTheme());
if (typeof document !== 'undefined') {
  document.addEventListener('daymerit:theme', () => {
    theme.value = activeTheme();
  });
}
export function infoLink(path: '/' | '/privacy' | '/terms') {
  const url = new URL(path, INFO_ORIGIN);
  const options =
    path === '/'
      ? { lang: getLanguage(), theme: theme.value, from: 'app' }
      : { theme: theme.value };
  url.search = new URLSearchParams(options).toString();
  return url.href;
}

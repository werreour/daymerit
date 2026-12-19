import { countView } from '../../browser/campaign.js';
import { APP_ORIGIN } from '../../browser/site.js';
import { activeTheme, previewTheme } from '../../browser/theme/theme.js';
import { tagFromUrl } from '../../shared/campaign.js';
import { signal } from '@preact/signals';
import { currentLanguage } from './copy.js';

const parameters = signal<URLSearchParams | null>(null);
export function initializeAppLinks() {
  const tag = tagFromUrl(new URL(location.href));
  const campaign = tag ? { utm: tag, visit: countView(tag).visit } : {};
  const sync = () => {
    parameters.value = new URLSearchParams({ from: 'info', theme: activeTheme(), ...campaign });
  };
  sync();
  document.addEventListener('daymerit:theme', sync);
}

export function appLink(path: '/' | '/connections' | '/rubric') {
  const url = new URL(path, APP_ORIGIN);
  if (parameters.value) {
    url.search = parameters.value.toString();
    url.searchParams.set('lang', currentLanguage.value);
  }
  return url.href;
}

export function noticeLink(path: '/privacy' | '/terms') {
  const theme = parameters.value?.get('theme');
  return theme && (theme !== 'system' || previewTheme()) ? `${path}?theme=${theme}` : path;
}

import { THEMES, type Theme } from '../../shared/theme.js';

const storageKey = 'ritm-theme';
const scheme = '(prefers-color-scheme: dark)';

function parseTheme(value: string | null | undefined) {
  return THEMES.find((option) => option === value);
}

export function previewTheme() {
  return parseTheme(new URLSearchParams(location.search).get('theme'));
}

export function storedTheme() {
  try {
    return parseTheme(localStorage.getItem(storageKey));
  } catch {
    return undefined;
  }
}

export function activeTheme(): Theme {
  return parseTheme(document.documentElement.dataset.theme) ?? 'system';
}

export function showTheme(theme: Theme) {
  const root = document.documentElement;
  const dark = theme === 'dark' || (theme === 'system' && matchMedia(scheme).matches);
  root.dataset.theme = theme;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.content = dark ? (meta.dataset.dark ?? '#112219') : (meta.dataset.light ?? '#ffffff');
  }
  document.dispatchEvent(new Event('daymerit:theme'));
}

export function rememberTheme(theme: Theme) {
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // A blocked storage area should not disable the current tab's controls.
  }
  showTheme(theme);
}

export function clearThemePreview() {
  const url = new URL(location.href);
  if (url.searchParams.has('theme')) {
    url.searchParams.delete('theme');
    history.replaceState(history.state, '', url);
  }
}

// Also runs in the small, blocking head script before the first paint.
export function initializeTheme() {
  const load = () => showTheme(previewTheme() ?? storedTheme() ?? 'system');
  load();
  function syncBrowserPreference() {
    if (!document.documentElement.hasAttribute('data-profile-theme') && !previewTheme()) {
      load();
    }
  }
  matchMedia(scheme).addEventListener('change', () => {
    if (activeTheme() === 'system') {
      showTheme('system');
    }
  });
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey || event.key === null) {
      syncBrowserPreference();
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      syncBrowserPreference();
    }
  });
}

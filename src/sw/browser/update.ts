import { initializeTheme } from '../../browser/theme/theme.js';
import { localDestination } from '../shared/cache-policy.js';
import { recoverShell } from './reset-shell.js';
import copy from '../../shared/i18n/bootstrap.json' with { type: 'json' };
import { normalizeLanguage, textLanguageTag } from '../../shared/i18n/languages.js';

function initialLanguage() {
  try {
    return normalizeLanguage(localStorage.getItem('ritm-language') || navigator.language);
  } catch {
    return normalizeLanguage(navigator.language);
  }
}

initializeTheme();
const language = initialLanguage();
const messages = copy[language];
const message = document.querySelector('p');
document.documentElement.lang = textLanguageTag(language);
if (message) {
  message.textContent = messages.updating;
}

async function update() {
  // An empty index cache serves this script at the original navigation URL.
  // Only the window can reliably preserve the full fragment during recovery.
  if (location.pathname !== '/sw-update.html' && location.pathname !== '/sw-update') {
    const next = location.pathname + location.search + location.hash;
    const failed = document.documentElement.dataset.failed ?? '';
    location.replace(
      `/sw-update.html#next=${encodeURIComponent(next)}&failed=${encodeURIComponent(failed)}`,
    );
    return;
  }
  const params = new URLSearchParams(location.hash.slice(1));
  const requested = params.get('next');
  const failed = params.get('failed');
  if (failed) {
    // A user-initiated reload may retry once the edge has converged.
    params.delete('failed');
    history.replaceState(null, '', `#${params.toString()}`);
  }
  const next = localDestination(requested);
  const safePath = requested && /^\/(?![/\\])/.test(requested) && !/[\\\r\n]/.test(requested);
  const force = Boolean(
    safePath && new URL(requested, location.origin).searchParams.has('reset-sw'),
  );
  if ('serviceWorker' in navigator) {
    await recoverShell(force, failed);
  }
  location.replace(next);
}
void update().catch(() => {
  history.replaceState(null, '', location.pathname);
  if (message) {
    message.textContent = messages.updateFailed;
  }
});

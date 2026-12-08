import { CACHE_PREFIX, localDestination } from '../shared/cache-policy.js';
import copy from '../../shared/i18n/bootstrap.json' with { type: 'json' };
import { normalizeLanguage } from '../../shared/i18n/languages.js';

function initialLanguage() {
  try {
    return normalizeLanguage(localStorage.getItem('ritm-language') || navigator.language);
  } catch {
    return normalizeLanguage(navigator.language);
  }
}

const language = initialLanguage();
const messages = copy[language];
const message = document.querySelector('p');
document.documentElement.lang = language;
if (message) {
  message.textContent = messages.updating;
}

async function update() {
  const next = localDestination(new URLSearchParams(location.hash.slice(1)).get('next'));
  const registrations =
    'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : [];
  await Promise.all(
    registrations
      .filter((registration) => registration.scope === `${location.origin}/`)
      .map((registration) => registration.unregister()),
  );
  if ('caches' in globalThis) {
    await Promise.all(
      (await caches.keys())
        .filter((key) => key.startsWith(CACHE_PREFIX))
        .map((key) => caches.delete(key)),
    );
  }
  const url = new URL(next, location.origin);
  if (url.origin !== location.origin || !/^\/(?![/\\])/.test(url.pathname)) {
    location.replace('/');
    return;
  }
  url.searchParams.set('__dm_bust', String(Date.now()));
  location.replace(url.pathname + url.search + url.hash);
}
void update().catch(() => {
  if (message) {
    message.textContent = messages.updateFailed;
  }
});

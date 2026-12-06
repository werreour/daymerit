import { CACHE_PREFIX, localDestination } from './service-worker/policy.js';
async function update() {
  // Keep the preceding deployed worker's query-based return route working during upgrade.
  const next = localDestination(
    new URLSearchParams(location.hash.slice(1)).get('next') ??
      new URL(location.href).searchParams.get('next'),
  );
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations
      .filter((registration) => registration.scope === location.origin + '/')
      .map((registration) => registration.unregister()),
  );
  await Promise.all(
    (await caches.keys())
      .filter((key) => key.startsWith(CACHE_PREFIX))
      .map((key) => caches.delete(key)),
  );
  const url = new URL(next, location.origin);
  url.searchParams.set('__dm_bust', String(Date.now()));
  location.replace(url.pathname + url.search + url.hash);
}
void update().catch(() => {
  const message = document.querySelector('p');
  if (message)
    message.textContent = 'Could not update. Check your connection, then reload this page.';
});

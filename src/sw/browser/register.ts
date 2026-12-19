import { currentBuild } from '../shared/version.js';
import { RESET_CACHE, SHELL_RECOVER, SHELL_UPDATE_LOCK } from '../shared/cache-policy.js';
import { shellBuild } from './worker-status.js';

export function registerAppShell() {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  if (new URL(location.href).searchParams.has('reset-sw')) {
    location.replace(
      `/sw-update.html#next=${encodeURIComponent(
        location.pathname + location.search + location.hash,
      )}`,
    );
    return;
  }
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data === SHELL_RECOVER && event.source === navigator.serviceWorker.controller) {
      const next = location.pathname + location.search + location.hash;
      location.replace(`/sw-update.html#next=${encodeURIComponent(next)}`);
    }
  });
  watchForeground();
  const url = new URL(location.href);
  if (url.searchParams.has('__dm_bust')) {
    url.searchParams.delete('__dm_bust');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  // Normal tabs share the recovery lock so they cannot replace an installing reset worker.
  const operation = navigator.locks
    ? navigator.locks.request(SHELL_UPDATE_LOCK, { mode: 'shared' }, ensureRegistration)
    : ensureRegistration();
  void operation.catch(() => undefined);
}

async function ensureRegistration(): Promise<void> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  const resetting = await caches.has(RESET_CACHE);
  if (existing?.installing || existing?.waiting) {
    return;
  }
  if (resetting) {
    // With a shared lock held, the exclusive updater cannot still own this marker.
    // A previous tab closed during reset. Let recovery take the exclusive lock again.
    if (navigator.locks) {
      const next = location.pathname + location.search + location.hash;
      location.replace(`/sw-update.html#next=${encodeURIComponent(next)}`);
    }
    return;
  }
  if (
    existing?.active &&
    new URL(existing.active.scriptURL).pathname === '/sw.js' &&
    existing.updateViaCache === 'none'
  ) {
    const recognized = await shellBuild(existing.active);
    if (recognized) {
      return;
    }
  }
  const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  if (!registration.installing && !registration.waiting) {
    // Upgrade legacy workers that cannot check version.json themselves.
    await registration.update();
  }
}

let watching = false;
function watchForeground() {
  if (watching) {
    return;
  }
  watching = true;
  let checking = false;
  let lastCheck = -Infinity;
  function onForeground() {
    if (document.visibilityState !== 'visible' || checking || performance.now() - lastCheck < 500) {
      return;
    }
    const controller = navigator.serviceWorker.controller;
    if (!controller) {
      return;
    }
    checking = true;
    lastCheck = performance.now();
    void Promise.all([shellBuild(controller), currentBuild()])
      .then(([active, latest]) => {
        if (active && active !== latest && navigator.serviceWorker.controller === controller) {
          const next = location.pathname + location.search + location.hash;
          location.replace(`/sw-update.html#next=${encodeURIComponent(next)}`);
        }
      })
      .catch(() => {
        /* Stay on the working generation when offline. */
      })
      .finally(() => {
        checking = false;
      });
  }
  window.addEventListener('focus', onForeground);
  document.addEventListener('visibilitychange', onForeground);
}

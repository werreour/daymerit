import { RESET_CACHE, SHELL_RESET_LOCK } from '../shared/cache-policy.js';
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
  const url = new URL(location.href);
  const resetId = url.searchParams.get('__dm_bust');
  if (url.searchParams.has('__dm_bust')) {
    url.searchParams.delete('__dm_bust');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
  // Normal tabs share the recovery lock so they cannot replace an installing reset worker.
  const register = () => ensureRegistration(resetId);
  const operation = navigator.locks
    ? navigator.locks.request(SHELL_RESET_LOCK, { mode: 'shared' }, register)
    : register();
  void operation.catch(() => undefined);
}

async function ensureRegistration(resetId: string | null): Promise<void> {
  const existing = await navigator.serviceWorker.getRegistration('/');
  const resetting = await caches.has(RESET_CACHE);
  if (resetting || existing?.installing || existing?.waiting) {
    return;
  }
  if (
    !resetId &&
    existing?.active &&
    new URL(existing.active.scriptURL).pathname === '/sw.js' &&
    existing.updateViaCache === 'none'
  ) {
    const recognized = await shellBuild(existing.active);
    if (recognized) {
      return;
    }
  }
  const script = resetId ? `/sw.js?reset=${encodeURIComponent(resetId)}` : '/sw.js';
  const registration = await navigator.serviceWorker.register(script, { updateViaCache: 'none' });
  if (!registration.installing && !registration.waiting) {
    // Upgrade legacy workers that cannot check version.json themselves.
    await registration.update();
  }
}

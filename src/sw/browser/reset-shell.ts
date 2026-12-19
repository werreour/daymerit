import { currentBuild } from '../shared/version.js';
import {
  CACHE_PREFIX,
  RESET_CACHE,
  RESET_KEY,
  SHELL_RESET_LOCK,
  SHELL_UPDATE_LOCK,
} from '../shared/cache-policy.js';
import { shellBuild } from './worker-status.js';

async function shellComplete(build: string): Promise<boolean> {
  const name = CACHE_PREFIX + build;
  return Boolean(await caches.match('/index.html', { cacheName: name }));
}

async function prepareReset(): Promise<string> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations
      .filter((registration) => registration.scope === `${location.origin}/`)
      .map((registration) => registration.unregister()),
  );
  await Promise.all(
    (await caches.keys())
      .filter((key) => key.startsWith(CACHE_PREFIX) || key === RESET_CACHE)
      .map((key) => caches.delete(key)),
  );
  // Another tab can retain the old active registration after unregister().
  const resetId = crypto.randomUUID();
  const marker = await caches.open(RESET_CACHE);
  await marker.put(RESET_KEY, new Response(resetId));
  return resetId;
}

function waitForActivation(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      worker.removeEventListener('statechange', observe);
      if (error) {
        reject(error);
        return;
      }
      resolve();
    };
    const observe = () => {
      if (worker.state === 'activated') {
        finish();
      }
      if (worker.state === 'redundant') {
        finish(new Error('The app shell could not be installed.'));
      }
    };
    const timeout = setTimeout(
      () => finish(new Error('The app shell installation timed out.')),
      45000,
    );
    worker.addEventListener('statechange', observe);
    observe();
  });
}

async function registerReplacement(): Promise<ServiceWorker> {
  const resetId = await prepareReset();
  const script = new URL(`/sw.js?reset=${encodeURIComponent(resetId)}`, location.origin).href;
  const registration = await navigator.serviceWorker.register(script, { updateViaCache: 'none' });
  const worker = [registration.installing, registration.waiting, registration.active].find(
    (candidate) => candidate?.scriptURL === script,
  );
  if (!worker) {
    throw new Error('The replacement app shell is unavailable.');
  }
  return worker;
}

async function installFreshShell(build: string): Promise<void> {
  // Older workers need this lock for cache misses. Chrome can wait for those
  // fetches to finish before activating our replacement, even with skipWaiting().
  const worker = navigator.locks
    ? await navigator.locks.request(SHELL_RESET_LOCK, registerReplacement)
    : await registerReplacement();
  await waitForActivation(worker);
  const installed = await shellBuild(worker);
  const complete = await shellComplete(build);
  const pending = await caches.has(RESET_CACHE);
  if (installed !== build || !complete || pending) {
    throw new Error('The replacement app shell is incomplete.');
  }
}

async function resetShell(force: boolean, failed: string | null): Promise<void> {
  const build = await currentBuild();
  if (failed === build) {
    throw Error('Published assets do not match this build.');
  }
  const registration = await navigator.serviceWorker.getRegistration('/');
  const installed = registration?.active ? await shellBuild(registration.active) : null;
  const complete = await shellComplete(build);
  // A tab queued behind another updater reuses its finished generation.
  const pending = await caches.has(RESET_CACHE);
  if (
    !force &&
    installed === build &&
    complete &&
    registration?.updateViaCache === 'none' &&
    !pending
  ) {
    return;
  }
  try {
    // Install here: the old controller can still refuse the application's JS.
    await installFreshShell(build);
  } catch (error) {
    await caches.delete(RESET_CACHE);
    throw error;
  }
}

export async function recoverShell(force = false, failed: string | null = null): Promise<void> {
  if (navigator.locks) {
    await navigator.locks.request(SHELL_UPDATE_LOCK, () => resetShell(force, failed));
    return;
  }
  await resetShell(force, failed);
}

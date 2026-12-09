import {
  CACHE_PREFIX,
  RESET_CACHE,
  RESET_KEY,
  SHELL_RESET_LOCK,
  STARTUP,
} from '../shared/cache-policy.js';
import { shellBuild } from './worker-status.js';

async function currentBuild(): Promise<string> {
  const response = await fetch('/version.json', {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  });
  const data: unknown = response.ok ? await response.json() : null;
  if (
    !data ||
    typeof data !== 'object' ||
    !('buildId' in data) ||
    typeof data.buildId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.buildId)
  ) {
    throw new Error('The app version is unavailable.');
  }
  return data.buildId;
}

async function shellComplete(build: string): Promise<boolean> {
  const name = CACHE_PREFIX + build;
  const exists = await caches.has(name);
  if (!exists) {
    return false;
  }
  const cache = await caches.open(name);
  const files = await Promise.all(STARTUP.map((path) => cache.match(path)));
  return files.every(Boolean);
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

async function installFreshShell(resetId: string, build: string): Promise<void> {
  const script = new URL(`/sw.js?reset=${encodeURIComponent(resetId)}`, location.origin).href;
  const registration = await navigator.serviceWorker.register(script, { updateViaCache: 'none' });
  const worker = [registration.installing, registration.waiting, registration.active].find(
    (candidate) => candidate?.scriptURL === script,
  );
  if (!worker) {
    throw new Error('The replacement app shell is unavailable.');
  }
  await waitForActivation(worker);
  const installed = await shellBuild(worker);
  const complete = await shellComplete(build);
  const pending = await caches.has(RESET_CACHE);
  if (installed !== build || !complete || pending) {
    throw new Error('The replacement app shell is incomplete.');
  }
}

async function resetShell(force: boolean): Promise<void> {
  const build = await currentBuild();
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
    const resetId = await prepareReset();
    // Install here: the old controller can still refuse the application's JS.
    await installFreshShell(resetId, build);
  } catch (error) {
    await caches.delete(RESET_CACHE);
    throw error;
  }
}

export async function recoverShell(force = false): Promise<void> {
  if (navigator.locks) {
    await navigator.locks.request(SHELL_RESET_LOCK, () => resetShell(force));
    return;
  }
  await resetShell(force);
}

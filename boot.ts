import { registerAppShell } from './service-worker-register.js';
// The document starts invisible, but still lays out, while its first screen settles.
let revealing: Promise<void> | undefined;
export function revealApp() {
  if (!document.documentElement.hasAttribute('data-booting')) return Promise.resolve();
  if (revealing) return revealing;
  revealing = (async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    document.documentElement.removeAttribute('data-booting');
    registerAppShell();
  })();
  return revealing;
}

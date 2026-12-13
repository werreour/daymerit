import { registerAppShell } from '../sw/browser/register.js';
// The document starts invisible, but still lays out, while its first screen settles.
let revealing: Promise<void> | undefined;
let shellStarted = false;
export function revealApp(fontsReady: Promise<unknown> = document.fonts.ready) {
  // Cache initialization and reset URL cleanup must not wait on fonts or animation frames.
  if (!shellStarted) {
    shellStarted = true;
    registerAppShell();
  }
  if (!document.documentElement.hasAttribute('data-booting')) {
    return Promise.resolve();
  }
  if (revealing) {
    return revealing;
  }
  revealing = (async () => {
    await fontsReady;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    document.documentElement.removeAttribute('data-booting');
  })();
  return revealing;
}

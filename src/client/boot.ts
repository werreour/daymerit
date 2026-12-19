import { registerAppShell } from '../sw/browser/register.js';
import { revealDocument } from '../browser/ui/reveal.js';

let revealing: Promise<void> | undefined;
export function revealApp() {
  if (!revealing) {
    // Reset URL cleanup and cache initialization must not wait on fonts or frames.
    registerAppShell();
    revealing = revealDocument();
  }
  return revealing;
}

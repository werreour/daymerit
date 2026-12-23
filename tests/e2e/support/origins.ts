import { test as base } from '@playwright/test';
export const INFO = 'http://127.0.0.1:8771';
const APP = 'http://127.0.0.1:8770';
export const STATS = 'http://127.0.0.1:8772';
const release = process.env.DAYMERIT_RELEASE_TESTS === '1';
export const infoHref = (release && process.env.INFO_URL) || INFO;
export const appHref = (release && process.env.PUBLIC_URL) || APP;

// Keep the release HTML, JS and service-worker fingerprints byte-for-byte intact.
// Only cross-site document navigations are redirected to the isolated servers.
export const test = base.extend({
  context: async ({ context }, use) => {
    if (release) {
      // The pinned bundle expects the installation origin. Map only the real
      // origin-only referrer that the isolated landing navigation supplied.
      await context.addInitScript(
        ({ app, info, configured }) => {
          if (location.origin === app && document.referrer === `${info}/`) {
            Object.defineProperty(document, 'referrer', { value: `${configured}/` });
          }
        },
        { app: APP, info: INFO, configured: infoHref },
      );
      for (const [origin, destination] of [
        [infoHref, INFO],
        [appHref, APP],
      ] as const) {
        if (origin === destination) {
          continue;
        }
        await context.route(`${origin}/**`, async (route) => {
          const request = route.request();
          if (!request.isNavigationRequest() || request.method() !== 'GET') {
            await route.abort();
            return;
          }
          const url = new URL(request.url());
          await route.fulfill({
            status: 302,
            headers: { location: destination + url.pathname + url.search },
          });
        });
      }
    }
    await use(context);
  },
});
export { expect } from '@playwright/test';

import type { Env } from '../../../src/server/core/types.js';
import type handlers from '../../../src/server/worker-handlers.js';
import { PUBLIC_SHELL_FILES, optionalAsset } from '../../../src/sw/shared/cache-policy.js';
import { duringUpgrade, enterPrevious, previousSchema } from './gate.js';

type ExecutionContext = NonNullable<Parameters<typeof handlers.fetch>[2]>;

function previousAssets(assets: Env['ASSETS']): Env['ASSETS'] {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      url.pathname = `/previous${url.pathname}`;
      const response = await assets.fetch(new Request(url, request));
      // Static Assets canonicalizes index.html and trailing slashes. Never
      // expose the private mount in a browser's next request.
      const location = response.headers.get('Location');
      const target = location && URL.parse(location, url);
      if (!target || target.origin !== url.origin || !target.pathname.startsWith('/previous/')) {
        return response;
      }
      target.pathname = target.pathname.slice('/previous'.length);
      const redirect = new Response(response.body, response);
      redirect.headers.set('Location', target.href);
      return redirect;
    },
  };
}

// Keep the old request alive for deferred Discord callbacks and Shortcuts
// memory writes. The HTTP acknowledgement must not wait on those tasks.
async function previousRequest(
  previous: typeof handlers,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  release: () => Promise<void>,
) {
  const tasks: Promise<unknown>[] = [];
  const tracked: ExecutionContext = {
    ...ctx,
    waitUntil(task) {
      tasks.push(task);
      ctx.waitUntil(task);
    },
    passThroughOnException: () => ctx.passThroughOnException(),
  };
  try {
    return await previous.fetch(request, { ...env, ASSETS: previousAssets(env.ASSETS) }, tracked);
  } finally {
    ctx.waitUntil(Promise.allSettled(tasks).then(release));
  }
}

// The asset service decodes and normalizes paths before resolving a file.
function privateMount(path: string) {
  try {
    const decoded = decodeURIComponent(path)
      .replaceAll('\\', '/')
      .replace(/\/{2,}/g, '/');
    // Asset normalization can hide the private prefix or escape the one added by previousAssets.
    return (
      decoded.split('/').some((segment) => segment === '.' || segment === '..') ||
      decoded === '/previous' ||
      decoded.startsWith('/previous/')
    );
  } catch {
    return true;
  }
}

const staticPaths = new Set([
  ...PUBLIC_SHELL_FILES,
  '/sw.js',
  '/sw-update',
  '/sw-update.html',
  '/sw-update.js',
  '/version.json',
]);

function versionResponse(path: string, response: Response, sha: string) {
  if (path !== '/version.json') {
    return response;
  }
  const tagged = new Response(response.body, response);
  tagged.headers.set('X-Daymerit-Transition', sha);
  return tagged;
}

export function transitionHandlers(
  previous: typeof handlers,
  current: typeof handlers,
  sha: string,
) {
  return {
    async fetch(request: Request, env: Env, ctx?: ExecutionContext) {
      if (!ctx) {
        throw Error('Missing execution context.');
      }
      const path = new URL(request.url).pathname;
      if (privateMount(path)) {
        return new Response(null, { status: 404 });
      }
      // Serve only known files directly. The root and app routes can record arrivals.
      if (
        (request.method === 'GET' || request.method === 'HEAD') &&
        (staticPaths.has(path) || optionalAsset(path))
      ) {
        const previousActive = await previousSchema(env.DB);
        if (!previousActive) {
          return env.ASSETS.fetch(request);
        }
        const asset = await previousAssets(env.ASSETS).fetch(request);
        return versionResponse(path, asset, sha);
      }
      const release = await enterPrevious(env.DB, 'http');
      if (!release) {
        return current.fetch(request, env, ctx);
      }
      const response = await previousRequest(previous, request, env, ctx, release);
      return versionResponse(path, response, sha);
    },
    queue(batch, env) {
      return duringUpgrade(
        env.DB,
        () => previous.queue(batch, env),
        () => current.queue(batch, env),
      );
    },
    scheduled(event, env) {
      return duringUpgrade(
        env.DB,
        () => previous.scheduled(event, env),
        () => current.scheduled(event, env),
      );
    },
  } satisfies typeof handlers;
}

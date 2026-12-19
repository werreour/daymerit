import dashboard from '../../src/stats/server/routes.js';
import type { StatsEnv } from '../../src/stats/server/env.js';
import { recordSiteMetric } from '../../src/server/http/arrivals.js';
import infoWorker from '../../src/site/worker.js';
import { readFile } from 'node:fs/promises';
// Isolated in-memory preview. Never load .env, send email, call AI, or connect to production.
import '../node-crypto.js';
import { existsSync } from 'node:fs';
import { extname } from 'node:path';
import { serve } from '@hono/node-server';
import { parse, serialize } from 'hono/utils/cookie';
import { hash } from '../../src/server/core/crypto.js';
import { randomSecret, wrapClientHash } from '../../src/server/core/passwords.js';
import type { Env } from '../../src/server/core/types.js';
import { createApprovedSession } from '../../src/server/models/sessions.js';
import { ensureUser } from '../helpers/accounts.js';
import worker from '../../src/server/worker-handlers.js';
import { isAppShellRoute } from '../../src/shared/app-routes.js';
import { deriveClientHash } from '../../src/shared/password-kdf.js';
import {
  CANONICAL_PAGES,
  PUBLIC_SHELL_FILES,
  canonicalPagePath,
  optionalAsset,
} from '../../src/sw/shared/cache-policy.js';
import { database } from '../database.js';
import { seedStats, mockCloudflare } from './stats.js';
import { readAssetHeaders } from './asset-headers.js';
import { createMemoryRateLimits } from './rate-limit.js';

const PREVIEW_SALT = '00112233445566778899aabbccddeeff';

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
};

const LEGACY_FORWARDING_SW = `
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin === self.location.origin && ['/terms', '/privacy'].includes(url.pathname))
    event.respondWith(caches.match(event.request).then(hit => hit || fetch(event.request)));
  if (url.origin === self.location.origin && ['/', '/app.js'].includes(url.pathname))
    event.respondWith(fetch(event.request, {cache: 'no-store'}));
});
`;

const SAMPLE_RUBRIC = {
  notes:
    '## General instruction\n\nTarget: **20 points per day**. Choose a value using the effort described in each rule.',
  rules: [
    {
      id: 'focus',
      title: 'Focused work',
      unit: 'session',
      points: { min: 1, max: 10 },
      criteria:
        'One point for a short session. Up to ten for sustained concentration and meaningful progress.',
    },
    {
      id: 'walk',
      title: 'Walk without a phone',
      unit: 'walk',
      points: 2,
      criteria: 'Time outdoors without using a phone.',
    },
  ],
};

const SAMPLE_EVENTS = [
  [
    'preview-1',
    '2026-12-05',
    '18:30',
    'Walk without a phone',
    2,
    'A quiet break after a busy afternoon.',
    'Forty-five minutes along the river.',
  ],
  [
    'preview-2',
    '2026-12-04',
    '17:40',
    'Focused work',
    8,
    'Needed uninterrupted time.',
    'Completed a difficult task.',
  ],
  [
    'preview-3',
    '2026-12-03',
    '13:10',
    'Distracted by the feed',
    -4,
    'Tired after lunch.',
    'Lost track of time scrolling.',
  ],
] as const;

// The demonstration login has activity. Keep the mobile login empty for First day.
const demoActivities = [
  [1, '08:15', 'Morning run', 6, 'Ran 5 km along the river before work.'],
  [1, '10:00', 'Finished a project proposal', 12, 'Reworked the budget and sent the final draft.'],
  [
    1,
    '19:30',
    'Portuguese conversation practice',
    4,
    'Practiced ordering food and giving directions.',
  ],
  [2, '12:40', 'Walk without a phone', 2, 'Took a quiet lunch break in the park.'],
  [2, '16:15', 'Cleared the repair backlog', 9, 'Fixed the loose shelf and the kitchen drawer.'],
  [3, '09:30', 'Focused work', 10, 'Wrote the first chapter of a new guide.'],
  [3, '18:30', 'Climbing session', 8, 'Finished two routes that had been giving me trouble.'],
  [4, '21:45', 'Stayed up scrolling', -3, 'Lost track of time after dinner.'],
  [5, '11:00', 'Saturday hike', 14, 'Walked the coastal trail with friends.'],
  [5, '17:00', 'Cooked for the week', 7, 'Made lentil soup and roasted vegetables.'],
  [7, '09:00', 'Planned the week', 3, 'Picked three priorities and blocked time for them.'],
  [7, '13:30', 'Reviewed a teammate’s draft', 6, 'Left comments on the examples and structure.'],
  [8, '07:30', 'Strength training', 8, 'Completed a full-body workout.'],
  [8, '15:00', 'Finished the first prototype', 13, 'Tested the main flow on a phone and laptop.'],
  [9, '18:15', 'Guitar practice', 4, 'Practiced chord changes for half an hour.'],
  [10, '09:45', 'Deep work session', 10, 'Finished a long-delayed report.'],
  [10, '19:00', 'Dinner with friends', 6, 'Hosted a small dinner at home.'],
  [11, '08:30', 'Bike ride', 7, 'Took the longer route along the waterfront.'],
  [11, '20:00', 'Read two chapters', 4, 'Finished the last part of a novel.'],
  [12, '11:00', 'Weekend market walk', 3, 'Picked up fresh fruit and bread.'],
] as const;

const previewFiles: Record<string, string> = {
  ...Object.fromEntries(
    [...PUBLIC_SHELL_FILES, '/sw.js', '/version.json', '/sw-update.html', '/sw-update.js'].map(
      (path) => [path, path.slice(1)],
    ),
  ),
  ...Object.fromEntries(
    Object.entries(CANONICAL_PAGES).map(([route, html]) => [route, html.slice(1)]),
  ),
};

function contentTypeFor(file: string): string {
  return CONTENT_TYPES[extname(file)] ?? 'text/javascript';
}

function resolvePreviewFile(pathname: string): string | undefined {
  if (previewFiles[pathname]) {
    return previewFiles[pathname];
  }
  if (isAppShellRoute(pathname)) {
    return 'index.html';
  }
  if (optionalAsset(pathname)) {
    return pathname.slice(1);
  }
  return undefined;
}

function createPreviewAssets(assetHeaders: Record<string, string>): Env['ASSETS'] {
  return {
    async fetch(request: Request) {
      const url = new URL(request.url);
      // Local-only migration fixture: reproduce a legacy controller that forwards
      // shell requests and never checks versions after losing its cache.
      if (url.pathname === '/sw.js' && url.searchParams.has('legacy-forwarding')) {
        return new Response(LEGACY_FORWARDING_SW, {
          headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' },
        });
      }

      // Match Workers Assets' production HTML canonicalization in local and CI checks.
      const canonical = canonicalPagePath(url.pathname);
      if (canonical) {
        return Response.redirect(new URL(canonical, request.url), 308);
      }

      const file = resolvePreviewFile(url.pathname);
      if (!file || !existsSync(`dist/${file}`)) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(await readFile(`dist/${file}`), {
        headers: {
          ...assetHeaders,
          'Cache-Control': 'no-store',
          'Content-Type': contentTypeFor(file),
        },
      });
    },
  };
}

async function seedPreviewEmailAccount(
  env: Env,
  sqlite: ReturnType<typeof database>['sqlite'],
  userId: string,
  email: string,
  passwordHash: string,
): Promise<void> {
  await ensureUser(env, userId);
  sqlite.prepare('UPDATE users SET terms_accepted=1 WHERE id=?').run(userId);
  sqlite
    .prepare(
      'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at,password_scheme) VALUES(?,?,?,?,?,?,?)',
    )
    .run(userId, email, passwordHash, PREVIEW_SALT, 1, 1, 'pbkdf2-hmac-v1');
}

async function seedPreviewDatabase(
  env: Env,
  sqlite: ReturnType<typeof database>['sqlite'],
): Promise<string> {
  await ensureUser(env, '123');
  sqlite.exec('UPDATE users SET terms_accepted=1');
  const previewSessionCookie = randomSecret();
  await createApprovedSession(env, {
    cookieHash: await hash(previewSessionCookie),
    now: Date.now(),
    userId: '123',
    authMethod: 'telegram',
  });

  const demoPassword = await wrapClientHash(
    env,
    await deriveClientHash('Daymerit-preview-123', PREVIEW_SALT),
  );
  await seedPreviewEmailAccount(env, sqlite, 'preview-email', 'demo@daymerit.test', demoPassword);
  await seedPreviewEmailAccount(
    env,
    sqlite,
    'preview-mobile',
    'mobile@daymerit.test',
    demoPassword,
  );

  sqlite
    .prepare('UPDATE user_rubrics SET document=? WHERE user_id=?')
    .run(JSON.stringify(SAMPLE_RUBRIC), '123');
  const insertEvent = sqlite.prepare(
    'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
  );
  for (const [id, date, time, title, points, context, description] of SAMPLE_EVENTS) {
    insertEvent.run(id, date, time, title, points, context, description, '123');
  }
  const month = new Date().toISOString().slice(0, 7);
  for (const [day, time, title, points, description] of demoActivities) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    insertEvent.run(
      `demo-${date}-${time.replace(':', '')}`,
      date,
      time,
      title,
      points,
      'Sample activity',
      description,
      'preview-email',
    );
  }
  return previewSessionCookie;
}

// Distinct local browser contexts represent distinct clients. Preserve realistic
// burst limits without treating the whole Playwright suite as one missing-IP visitor.
function assignPreviewClient(headers: Headers): string | null {
  const stored = parse(headers.get('Cookie') ?? '', 'daymerit_preview').daymerit_preview;
  const known = typeof stored === 'string' && /^[a-f0-9]{32}$/.test(stored);
  const id = known ? stored : crypto.randomUUID().replaceAll('-', '');
  headers.set('CF-Connecting-IP', `fd00:${id.slice(0, 4)}:${id.slice(4, 8)}:${id.slice(8, 12)}::`);
  if (known) {
    return null;
  }
  return serialize('daymerit_preview', id, {
    path: '/',
    httpOnly: true,
    sameSite: 'Strict',
  });
}

function appendPreviewCookie(response: Response, previewCookie: string | null): Response {
  if (!previewCookie) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', previewCookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const { DB, sqlite } = database();
const rateLimits = createMemoryRateLimits();
const assetHeaders = readAssetHeaders();
const port = Number(process.env.PORT || 8767);
const origin = `http://127.0.0.1:${port}`;
const env: Env = {
  DB,
  ...rateLimits.bindings,
  PASSWORD_PEPPER: 'local-preview-only-pepper-never-use-in-production',
  PUBLIC_URL: origin,
  INFO_URL: `http://127.0.0.1:${port + 1}`,
  EMAIL_PREVIEW: 'true',
  ASSETS: createPreviewAssets(assetHeaders),
};
const previewSessionCookie = await seedPreviewDatabase(env, sqlite);

const statsDemo = process.env.DAYMERIT_STATS_PREVIEW === '1';
const adminEnv: StatsEnv = { ...env, ASSETS: staticAssets('output/build/stats') };
const statsIdentity = `acct_${crypto.randomUUID()}`;
adminEnv.STATS_ACCOUNT_ID = statsIdentity;
await seedPreviewEmailAccount(
  env,
  sqlite,
  statsIdentity,
  'owner@daymerit.test',
  await wrapClientHash(env, await deriveClientHash('Daymerit-preview-123', PREVIEW_SALT)),
);
if (statsDemo) {
  seedStats(sqlite);
  mockCloudflare(adminEnv);
}
const adminServer = serve({
  hostname: '127.0.0.1',
  port: port + 2,
  async fetch(request: Request) {
    const response = await dashboard.fetch(request, adminEnv);
    if (statsDemo && new URL(request.url).pathname === '/api/stats' && response.ok) {
      response.headers.set('X-Daymerit-Preview', 'sample');
    }
    return response;
  },
});

async function handlePreviewRequest(request: Request): Promise<Response> {
  if (
    request.method === 'POST' &&
    ['recovery', 'verified'].includes(request.headers.get('x-preview-fixture') ?? '') &&
    new URL(request.url).pathname === '/__fixtures/recovery'
  ) {
    const id = crypto.randomUUID();
    const email = `recovery-${id}@daymerit.test`;
    const proof = await deriveClientHash(
      request.headers.get('x-preview-fixture') === 'verified'
        ? 'Daymerit-preview-123'
        : randomSecret(),
      PREVIEW_SALT,
    );
    await seedPreviewEmailAccount(env, sqlite, id, email, await wrapClientHash(env, proof));
    return new Response(email);
  }
  const headers = new Headers(request.headers);
  const previewCookie = assignPreviewClient(headers);
  // Synthetic review data is opt-in and exists only inside this local preview process.
  if (request.headers.get('x-preview-fixture') === 'true') {
    headers.set('Cookie', `ritm_browser=${previewSessionCookie}`);
  }
  const response = await worker.fetch(new Request(request, { headers }), env);
  return appendPreviewCookie(response, previewCookie);
}

const server = serve(
  {
    fetch: handlePreviewRequest,
    hostname: '127.0.0.1',
    port,
  },
  () => console.log(`Isolated Daymerit preview: ${origin}`),
);

function staticAssets(directory: string) {
  return {
    async fetch(request: Request) {
      const url = new URL(request.url);
      if (!['GET', 'HEAD'].includes(request.method) || !/^\/[A-Za-z0-9._/-]*$/.test(url.pathname)) {
        return new Response(null, { status: 404 });
      }
      if (url.pathname.endsWith('.html') && url.pathname !== '/sw-update.html') {
        return Response.redirect(
          new URL(url.pathname === '/index.html' ? '/' : url.pathname.slice(0, -5), url),
          308,
        );
      }
      const file =
        url.pathname === '/'
          ? 'index.html'
          : url.pathname.slice(1) + (url.pathname.includes('.') ? '' : '.html');
      if (!existsSync(`${directory}/${file}`)) {
        return new Response(null, { status: 404 });
      }
      return new Response(await readFile(`${directory}/${file}`), {
        headers: { ...assetHeaders, 'Content-Type': contentTypeFor(file) },
      });
    },
  };
}
const siteServer = serve({
  hostname: '127.0.0.1',
  port: port + 1,
  fetch: (request) =>
    infoWorker.fetch(request, {
      ASSETS: staticAssets('output/build/site'),
      RL_SITE_METRICS: { limit: async () => ({ success: true }) },
      METRICS: { record: (ip, metric) => recordSiteMetric(env, ip, metric) },
    }),
});
let closing = false;
function shutdown(): void {
  if (closing) {
    return;
  }
  closing = true;
  siteServer.close();
  adminServer.close();
  server.close(() => {
    sqlite.close();
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

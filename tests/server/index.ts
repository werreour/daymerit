// In-memory local preview. Never load .env, send email, call AI, or connect to production.
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { serve } from '@hono/node-server';
import { parse, serialize } from 'hono/utils/cookie';
import { timestamp } from '../../src/server/core/clock.js';
import { hash } from '../../src/server/core/crypto.js';
import { randomSecret, wrapClientHash } from '../../src/server/core/passwords.js';
import type { Env } from '../../src/server/core/types.js';
import { insertApprovedSession } from '../../src/server/models/sessions.js';
import { ensureUser } from '../../src/server/models/users.js';
import worker from '../../src/server/worker.js';
import { isAppShellRoute } from '../../src/shared/app-routes.js';
import { deriveClientHash } from '../../src/shared/password-kdf.js';
import {
  CANONICAL_PAGES,
  STARTUP,
  canonicalPagePath,
  optionalAsset,
} from '../../src/sw/shared/cache-policy.js';
import { database } from '../database.js';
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
  '.mp4': 'video/mp4',
};

const LEGACY_FORWARDING_SW = `
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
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

const previewFiles: Record<string, string> = {
  ...Object.fromEntries(
    [...STARTUP, '/sw.js', '/version.json', '/sw-update.html', '/sw-update.js'].map((path) => [
      path,
      path.slice(1),
    ]),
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
    fetch(request: Request) {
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
      return new Response(readFileSync(`dist/${file}`), {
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
  const previewSessionCookie = randomSecret();
  await insertApprovedSession(env, {
    cookieHash: await hash(previewSessionCookie),
    requestHash: await hash(randomSecret()),
    now: timestamp(),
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
  EMAIL_PREVIEW: 'true',
  ASSETS: createPreviewAssets(assetHeaders),
};
const previewSessionCookie = await seedPreviewDatabase(env, sqlite);

async function handlePreviewRequest(request: Request): Promise<Response> {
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

let closing = false;
function shutdown(): void {
  if (closing) {
    return;
  }
  closing = true;
  server.close(() => {
    sqlite.close();
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

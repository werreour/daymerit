import { PUBLIC_ASSETS } from '../src/shared/assets.js';
import { deriveClientHash } from '../src/shared/password-kdf.js';
import { wrapClientHash } from '../src/server/passwords.js';
// In-memory local preview. Never load .env, send email, call AI, or connect to production.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { Env } from '../src/server/types.js';
import { ensureUser } from '../src/server/auth/users.js';
import worker from '../src/server/worker.js';
import { database } from '../tests/database.js';
const { DB, sqlite } = database();
const port = Number(process.env.PORT || 8767),
  origin = 'http://127.0.0.1:' + port;
const env: Env = {
  DB,
  PASSWORD_PEPPER: 'local-preview-only-pepper-never-use-in-production',
  APP_TOKEN: 'preview-internal-key-'.repeat(3),
  TELEGRAM_ALLOWED_USER_IDS: '123',
  PUBLIC_URL: origin,
  EMAIL_PREVIEW: 'true',
  ASSETS: {
    fetch(request: Request) {
      const pathname = new URL(request.url).pathname;
      // Local-only migration fixture: reproduce a legacy controller that forwards
      // shell requests and never checks versions after losing its cache.
      if (pathname === '/sw.js' && new URL(request.url).searchParams.has('legacy-forwarding'))
        return new Response(
          `
          self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
          self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
          self.addEventListener('fetch', event => {
            const url = new URL(event.request.url);
            if (url.origin === self.location.origin && ['/', '/app.js'].includes(url.pathname))
              event.respondWith(fetch(event.request, {cache: 'no-store'}));
          });
        `,
          { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' } },
        );

      // Match Workers Assets' production HTML canonicalization in local and CI checks.
      if (['/index.html', '/connect.html', '/terms.html', '/privacy.html'].includes(pathname))
        return Response.redirect(
          new URL(pathname === '/index.html' ? '/' : pathname.slice(0, -5), request.url),
          308,
        );
      const files: Record<string, string> = {
        '/': 'index.html',
        '/index.html': 'index.html',
        '/sw.js': 'sw.js',
        '/version.json': 'version.json',
        '/sw-update.html': 'sw-update.html',
        '/sw-update.js': 'sw-update.js',
        '/connect': 'connect.html',
        '/terms': 'terms.html',
        '/privacy': 'privacy.html',
        '/connect.html': 'connect.html',
        '/app.js': 'app.js',
        '/connect-page.js': 'connect-page.js',
        '/styles.css': 'styles.css',
      };
      const file =
        files[pathname] ||
        (PUBLIC_ASSETS.includes(pathname) ? pathname.slice(1) : undefined) ||
        (/^\/password-strength-[a-f0-9]{16}\.js$/.test(pathname) ? pathname.slice(1) : undefined);
      if (!file) return new Response('Not found', { status: 404 });
      return new Response(readFileSync('dist/' + file), {
        headers: {
          'Cache-Control': 'no-store',
          'Content-Type': file.endsWith('.svg')
            ? 'image/svg+xml'
            : file.endsWith('.png')
              ? 'image/png'
              : file.endsWith('.ico')
                ? 'image/x-icon'
                : file.endsWith('.webmanifest')
                  ? 'application/manifest+json'
                  : file.endsWith('.json')
                    ? 'application/json'
                    : file.endsWith('.html')
                      ? 'text/html'
                      : file.endsWith('.css')
                        ? 'text/css'
                        : 'text/javascript',
        },
      });
    },
  },
};
await ensureUser(env, '123');
await ensureUser(env, 'preview-email');
const demoPassword = await wrapClientHash(
  env,
  await deriveClientHash('Daymerit-preview-123', '00112233445566778899aabbccddeeff'),
);
sqlite
  .prepare(
    'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at,password_scheme) VALUES(?,?,?,?,?,?,?)',
  )
  .run(
    'preview-email',
    'demo@daymerit.test',
    demoPassword,
    '00112233445566778899aabbccddeeff',
    1,
    1,
    'pbkdf2-hmac-v1',
  );
await ensureUser(env, 'preview-mobile');
sqlite
  .prepare(
    'INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at,password_scheme) VALUES(?,?,?,?,?,?,?)',
  )
  .run(
    'preview-mobile',
    'mobile@daymerit.test',
    demoPassword,
    '00112233445566778899aabbccddeeff',
    1,
    1,
    'pbkdf2-hmac-v1',
  );
const sample = {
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
sqlite
  .prepare('UPDATE user_rubrics SET document=? WHERE user_id=?')
  .run(JSON.stringify(sample), '123');
for (const [id, date, time, title, points, context, description] of [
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
] as const)
  sqlite
    .prepare(
      'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
    )
    .run(id, date, time, title, points, context, description, '123');
async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url || '/', origin);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += bytes.length;
    if (size > 150000) {
      res.writeHead(413);
      res.end();
      return;
    }
    chunks.push(bytes);
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers))
    if (value) headers.set(name, Array.isArray(value) ? value.join(',') : value);
  // Synthetic review data is opt-in and exists only inside this local preview process.
  if (url.searchParams.get('qa') === 'preview') headers.set('Cookie', '');
  if (req.headers['x-preview-fixture'] === 'true') {
    headers.set('Authorization', 'Bearer ' + env.APP_TOKEN);
    headers.set('X-Ritm-User-Id', '123');
  }
  const content = Buffer.concat(chunks);
  const response = await worker.fetch(
    new Request(url, {
      method: req.method || 'GET',
      headers,
      ...(content.length ? { body: new Uint8Array(content) } : {}),
    }),
    env,
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
const server = http.createServer((req, res) => {
  void handle(req, res).catch(() => {
    res.writeHead(500);
    res.end('Preview request failed');
  });
});
server.listen(port, '127.0.0.1', () => console.log('Isolated Daymerit preview: ' + origin));
process.on('SIGTERM', () => {
  server.close();
  sqlite.close();
});

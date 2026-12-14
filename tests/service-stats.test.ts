import { countVisit } from '../src/server/models/campaign.js';
import { countReferrer, sourceDomain } from '../src/server/models/referrers.js';
import { cloudflareStats } from '../src/shared/cloudflare.js';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createHarness } from './auth-harness.js';
import { cookie, issueBrowserSession, tokenFrom, testJson } from './support.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../src/server/use-cases/auth/telegram-approval.js';
import { Usage, pruneUsage, readServiceStats } from '../src/server/models/usage.js';
import { ensureUser } from '../src/server/models/users.js';
import { serviceStats } from '../src/shared/stats.js';
import { Calendar } from '../src/server/use-cases/calendar.js';

test('both reports follow the Daymerit account across sign-in methods and reject a moved Telegram link', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, registerEmailAccount, loginWithTelegram, linkTelegramToAccount } =
    createHarness();
  onTestFinished(() => sqlite.close());
  const owner = await registerEmailAccount('owner@daymerit.example', 'owner-report-password-123');
  const other = await registerEmailAccount('someone@daymerit.example', 'other-report-password-123');
  const reports = async (cookie: string, status: number) => {
    for (const path of ['/api/stats', '/api/stats/cloudflare']) {
      const result = await request(path, { cookie });
      assert.equal(result.status, status);
    }
  };
  env.STATS_ACCOUNT_ID = owner.user.id;
  await reports(owner.sessionCookie, 200);
  await reports(other.sessionCookie, 404);
  await linkTelegramToAccount(owner.sessionCookie, '421');
  const telegram = await loginWithTelegram('421');
  assert.equal(telegram.user.id, owner.user.id);
  await reports(telegram.sessionCookie, 200);
  env.STATS_ACCOUNT_ID = '421';
  await reports(telegram.sessionCookie, 404);
  env.STATS_ACCOUNT_ID = owner.user.id;
  sqlite.prepare("UPDATE linked_accounts SET user_id=? WHERE provider_id='421'").run(other.user.id);
  await reports(telegram.sessionCookie, 404);
  await reports((await loginWithTelegram('421')).sessionCookie, 404);
  await reports(owner.sessionCookie, 200);
  env.DEPLOY_ENV = 'preview';
  env.PREVIEW_GENERATION = 'preview-a';
  env.PREVIEW_ALLOWED_EMAIL_DOMAIN = 'daymerit.example';
  env.TELEGRAM_ADMIN_USER_ID = '421';
  sqlite.exec("INSERT INTO preview_release VALUES(1,'preview-a')");
  await reports(owner.sessionCookie, 404);
});

test('stats require a live link for Telegram sign-in, exclude non-calendar activity and deduplicate accounts', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  const path = '/api/stats';
  assert.equal((await request(path)).status, 401);
  const owner = await loginWithTelegram('421');
  const auth = { cookie: owner.sessionCookie };
  assert.equal((await request(path, auth)).status, 404);
  env.STATS_ACCOUNT_ID = '421';
  const stranger = await loginWithTelegram('422');
  assert.equal((await request(path, { cookie: stranger.sessionCookie })).status, 404);
  assert.equal(
    (await request(path, { cookie: await issueBrowserSession(env, owner.user.id, 'email') }))
      .status,
    403,
  );
  assert.equal(
    (await request(path, { ...auth, headers: { Origin: 'https://other.test' } })).status,
    403,
  );
  const profile = await request('/api/profile', auth);
  assert.equal(Object.hasOwn(await profile.json(), 'service'), false);
  await request('/api/rubric', auth);
  await request('/api/events/missing', auth);
  assert.deepEqual((await readServiceStats(env)).days, []);
  const event = {
    id: 'tested',
    date: '2020-01-02',
    time: '13:00',
    title: 'Private entry',
    points: 2,
  };
  for (let i = 0; i < 2; i++) {
    assert.equal(
      (await request('/api/events', { ...auth, method: 'POST', data: event })).status,
      201,
    );
  }
  await request('/api/calendar?month=2026-01', auth);
  await request('/api/events', auth);
  const mcp = new Calendar(env, owner.user.id, 'mcp');
  await mcp.createActivity({ ...event, id: 'another', context: '', description: '' });
  for (const [i, amount] of [2, 3, 7, 5].entries()) {
    const user = await ensureUser(env, `private-${i}`);
    sqlite
      .prepare(
        "INSERT INTO account_emails(user_id,email,password_hash,salt,created_at) VALUES (?,?,'fake','fake',1)",
      )
      .run(user.id, `fixture-${i}@daymerit.example`);
    await new Usage(env, user.id, 'telegram').record('cost', amount * 1e10);
  }
  await new Usage(env, 'private-0', 'shortcuts').record('cost', 4e10);
  const orphan = await ensureUser(env, 'orphan');
  const orphanUsage = new Usage(env, orphan.id, 'telegram');
  await orphanUsage.record('cost', 99e10);
  await orphanUsage.record('read');
  const response = await request(path, auth);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const stats = serviceStats.parse(await response.json());
  assert.equal(stats.accounts, 6);
  assert.equal(stats.services, 0);
  sqlite.exec("UPDATE users SET service=1 WHERE id IN ('private-2','orphan')");
  const filtered = await readServiceStats(env);
  assert.equal(filtered.accounts, 5);
  assert.equal(filtered.services, 1);
  assert.deepEqual(filtered.topUsd, [6, 5, 3]);
  assert.equal(stats.totalUsd, 21);
  assert.equal(filtered.totalUsd, 14);
  sqlite.prepare('UPDATE users SET service=1 WHERE id=?').run(owner.user.id);
  const inactive = await readServiceStats(env);
  assert.deepEqual(inactive.days, []);
  assert.deepEqual(inactive.breakdown, []);
  sqlite.exec('UPDATE users SET service=0');
  assert.throws(() => sqlite.exec("UPDATE users SET service=2 WHERE id='private-2'"), /CHECK/);
  assert.deepEqual(stats.days, [{ day: stats.today, active: 1 }]);
  assert.deepEqual(stats.topUsd, [7, 6, 5]);
  assert.deepEqual(
    stats.breakdown.map((r) => [r.channel, r.readers, r.creators, r.additions]),
    [
      ['mcp', 0, 1, 1],
      ['web', 1, 1, 1],
    ],
  );
  assert.doesNotMatch(JSON.stringify(stats), /private|421|422|tested/i);
  sqlite.exec("DELETE FROM linked_accounts WHERE provider_id='421'");
  assert.equal((await request(path, auth)).status, 404);
  assert.deepEqual((await readServiceStats(env)).days, []);
  sqlite.exec("DELETE FROM users WHERE id='private-0'");
  assert.deepEqual((await readServiceStats(env)).topUsd, [7, 5, 3]);
  sqlite.exec("UPDATE daily_usage SET day=date('now','-30 days')");
  assert.deepEqual((await readServiceStats(env)).days, []);
  await pruneUsage(env);
  assert.equal(sqlite.prepare('SELECT * FROM daily_usage').get(), undefined);
});

test('one tagged view can convert once, only on account creation, through Telegram or an email link opened elsewhere', async ({
  onTestFinished,
}) => {
  const { env, sqlite, rawPost, request, emails } = createHarness();
  onTestFinished(() => sqlite.close());
  env.STATS_ACCOUNT_ID = '123';
  for (const body of [{}, { termsAccepted: false }, { termsAccepted: 'true' }]) {
    const rejected = await rawPost('/api/auth/telegram/agreement', body);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.headers.get('set-cookie'), null);
  }
  const click = async (tag: string) => {
    const campaign = { tag, visit: crypto.randomUUID() };
    assert.equal((await rawPost('/api/visit', campaign)).status, 204);
    return campaign;
  };
  const telegram = async (id: string, campaign: unknown) => {
    const start = await rawPost('/api/auth/request', { campaign });
    const challenge = new URL((await start.json()).botUrl).searchParams.get('start')!.slice(5);
    const inspection = await inspectTelegramAuth(env, challenge, id);
    assert.equal(inspection.metadata.visit, undefined);
    await decideTelegramAuth(env, challenge, id, 'approve');
    const status = await request('/api/auth/status', { cookie: cookie(start) });
    assert.equal(status.status, 200);
    const body = await status.json();
    if (body.status === 'agreement') {
      const { agreementId } = await testJson(
        await request('/api/auth/options', { cookie: cookie(start) }),
      );
      assert.equal(
        (
          await rawPost(
            '/api/auth/telegram/agreement',
            { termsAccepted: true, agreementId },
            cookie(start),
          )
        ).status,
        200,
      );
    }
  };
  const insta = await click('insta');
  await rawPost('/api/visit', insta);
  await telegram('555', insta);
  await telegram('556', insta);
  await telegram('555', await click('returning'));
  const expired = await click('expired');
  sqlite.exec("UPDATE campaign_visits SET expires_at=0 WHERE tag='expired'");
  await telegram('557', expired);
  const campaign = await click('newsletter');
  const email = 'person@example.test';
  await rawPost('/api/auth/register', { campaign, email });
  const token = tokenFrom(emails.at(-1)?.text ?? '');
  assert.equal(
    (await readServiceStats(env)).campaigns.find((row) => row.tag === 'newsletter')?.signups,
    0,
  );
  const complete = () =>
    request('/api/auth/email/complete', {
      method: 'POST',
      data: { token, password: 'Example-pass-123!' },
    });
  assert.equal((await complete()).status, 200);
  assert.equal((await complete()).status, 410);
  assert.deepEqual((await readServiceStats(env)).campaigns, [
    { tag: 'expired', views: 1, signups: 0 },
    { tag: 'insta', views: 1, signups: 1 },
    { tag: 'newsletter', views: 1, signups: 1 },
    { tag: 'returning', views: 1, signups: 0 },
  ]);
});

test('rolling reports deduplicate users per channel, include boundary dates and exclude older conversions', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  env.STATS_ACCOUNT_ID = '221';
  const owner = await loginWithTelegram('221');
  await loginWithTelegram('222');
  await loginWithTelegram('223');
  sqlite.exec(`INSERT INTO daily_usage(day,user_id,channel,did_read,additions,usd_ticks) VALUES
 (CURRENT_DATE,'221','web',1,1,10000000000),
 (date('now','-6 days'),'221','web',1,2,10000000000),
 (date('now','-6 days'),'222','telegram',1,0,10000000000),
 (date('now','-7 days'),'223','web',0,1,30000000000),
 (date('now','-30 days'),'223','web',0,1,40000000000);
 INSERT INTO daily_campaigns VALUES(date('now','-7 days'),'news',3,1)`);
  const query = async (days: string) =>
    serviceStats.parse(
      await (await request(`/api/stats?days=${days}`, { cookie: owner.sessionCookie })).json(),
    );
  const day = await query('1');
  const week = await query('7');
  const month = await query('30');
  assert.deepEqual([day.active, week.active, month.active], [1, 2, 3]);
  assert.deepEqual([day.days.length, week.days.length, month.days.length], [1, 2, 3]);
  assert.deepEqual(
    [day.breakdown.length, week.breakdown.length, month.breakdown.length],
    [1, 3, 4],
  );
  assert.deepEqual(
    week.totals.find((r) => r.channel === 'web'),
    { channel: 'web', active: 1, readers: 1, creators: 1, additions: 3 },
  );
  assert.deepEqual(week.topUsd, [2, 1]);
  assert.deepEqual(month.topUsd, [3, 2, 1]);
  assert.equal(week.campaigns.length, 0);
  assert.equal(month.campaigns.length, 1);
  assert.equal((await request('/api/stats?days=90', { cookie: owner.sessionCookie })).status, 400);
});

test('Cloudflare is isolated from unauthorized sessions, other resources and partial GraphQL failures', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  const path = '/api/stats/cloudflare?days=7';
  env.STATS_ACCOUNT_ID = '421';
  const owner = await loginWithTelegram('421');
  const other = await loginWithTelegram('422');
  const auth = { cookie: owner.sessionCookie };
  const disabled = await request(path, auth);
  assert.equal(cloudflareStats.parse(await disabled.json()).configured, false);
  const calls: string[] = [];
  let redirect = false;
  Object.assign(env, {
    CF_ANALYTICS_API_TOKEN: 'server-only',
    CF_ANALYTICS_ACCOUNT_ID: 'account-only',
    CF_ANALYTICS_WORKER: 'worker-only',
    CF_ANALYTICS_DATABASE_ID: 'db-only',
  });
  env.analyticsFetch = async (url, options) => {
    if (
      url !== 'https://api.cloudflare.com/client/v4/graphql' ||
      options?.redirect !== 'manual' ||
      new Headers(options?.headers).get('Authorization') !== 'Bearer server-only' ||
      typeof options?.body !== 'string'
    ) {
      throw Error('Invalid request');
    }
    const query = options.body;
    calls.push(query);
    if (redirect) {
      return Response.redirect('https://example.test/private-redirect', 302);
    }
    if (query.includes('workersInvocationsAdaptive')) {
      return Response.json({ errors: [{ message: 'private diagnostic' }] });
    }
    return Response.json({
      data: {
        viewer: {
          accounts: [
            {
              usage: [{ sum: { readQueries: 20, writeQueries: 2, rowsRead: 230, rowsWritten: 2 } }],
              dailyDb: [
                { dimensions: { date: '2026-12-10' }, sum: { rowsRead: 30, rowsWritten: 4 } },
              ],
              storage: [{ max: { databaseSizeBytes: 1024 } }],
            },
          ],
        },
      },
    });
  };
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, { cookie: other.sessionCookie })).status, 404);
  assert.equal((await request('/api/stats/cloudflare?days=all', auth)).status, 400);
  assert.equal(calls.length, 0);
  const report = await request(path, auth);
  assert.equal(report.headers.get('Cache-Control'), 'no-store');
  const stats = cloudflareStats.parse(await report.json());
  assert.equal(calls.length, 2);
  assert.ok(calls.every((s) => s.includes('account-only')));
  assert.ok(calls.some((s) => s.includes('db-only')));
  assert.ok(calls.some((s) => s.includes('worker-only')));
  assert.ok(calls.every((query) => !query.includes('rum') && !query.includes('requestHost')));
  assert.deepEqual(stats.database?.daily, [{ day: '2026-12-10', rowsRead: 30, rowsWritten: 4 }]);
  assert.equal(stats.worker, null);
  assert.equal(stats.database?.peakBytes, 1024);
  assert.doesNotMatch(JSON.stringify(stats), /private diagnostic|-only/);
  redirect = true;
  const redirected = await request(path, auth);
  assert.deepEqual(await redirected.json(), { configured: true, worker: null, database: null });
  assert.equal(calls.length, 4);
  env.CF_ANALYTICS_API_TOKEN = 'disabled';
  const removed = await request(path, auth);
  assert.equal(cloudflareStats.parse(await removed.json()).configured, false);
  assert.equal(calls.length, 4);
});

test('shared hosting distinguishes sites while retaining only the public domain', () => {
  const host = 'calendar.owner.workers.dev';
  assert.equal(sourceDomain('https://other.workers.dev/', host), 'workers.dev');
  assert.equal(sourceDomain('https://landing.owner.workers.dev/', host), 'Internal');
  assert.equal(sourceDomain('https://blog.example.org/', 'app.example.org'), 'Internal');
});

test('landing counts only network document loads and stores no path, IP or subdomain', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request } = createHarness();
  onTestFinished(() => sqlite.close());
  const headers = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
  const landing = (referer: string) =>
    request('/landing?utm=ad', { headers: { ...headers, Referer: referer } });
  await landing('https://example.com');
  env.STATS_ACCOUNT_ID = '123';
  await request('/landing');
  await request('/landing', { headers: { ...headers, 'Sec-Purpose': 'prefetch' } });
  await request('/landing', { headers, method: 'HEAD' });
  assert.equal((await readServiceStats(env)).referrers.total, 0);
  await landing('https://sensitive.blog.example.co.uk/private?secret=hidden');
  await landing('https://example.co.uk/');
  await landing('https://ritm.test/settings');
  await landing('http://127.0.0.1:8080/');
  await landing('bad');
  await request('/landing', { headers });
  const result = await readServiceStats(env);
  assert.deepEqual(result.referrers, {
    total: 6,
    sources: [
      { name: 'Direct / unknown', count: 3 },
      { name: 'example.co.uk', count: 2 },
      { name: 'Internal', count: 1 },
    ],
  });
  sqlite.exec("INSERT INTO daily_referrers VALUES(date('now','-30 days'),'expired.com',99)");
  await pruneUsage(env);
  assert.equal(
    sqlite.prepare("SELECT source FROM daily_referrers WHERE source='expired.com'").get(),
    undefined,
  );
  env.ASSETS = { fetch: () => new Response('missing', { status: 404 }) };
  assert.equal((await landing('https://example.com')).status, 404);
  assert.equal((await readServiceStats(env)).referrers.total, 6);
});

test('app and landing share referrers, skipping internal handoffs and auth requests', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request } = createHarness();
  onTestFinished(() => sqlite.close());
  env.STATS_ACCOUNT_ID = '123';
  const headers = {
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Dest': 'document',
    Referer: 'https://blog.example.org/article',
  };
  for (const url of ['/landing', '/?utm=ad', '/rubric', '/connections/siri/ios']) {
    await request(url, { headers });
  }
  for (const url of ['/?utm=ad&visit=receipt', '/?oauth=secret', '/?email=secret', '/stats']) {
    await request(url, { headers });
  }
  await request('/', { headers: { ...headers, 'Sec-Fetch-Site': 'same-origin' } });
  assert.deepEqual((await readServiceStats(env)).referrers, {
    total: 4,
    sources: [{ name: 'example.org', count: 4 }],
  });
});

test('referrer report keeps a bounded number of domains and includes the long tail in the total', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = createHarness();
  onTestFinished(() => sqlite.close());
  for (let i = 0; i < 108; i++) {
    await countReferrer(env, `site-${i}.com`);
  }
  await countReferrer(env, 'site-7.com');
  const { referrers } = await readServiceStats(env);
  assert.equal(referrers.total, 109);
  assert.equal(referrers.sources.length, 5);
  assert.deepEqual(referrers.sources[0], { name: 'Other', count: 8 });
  assert.deepEqual(referrers.sources[1], { name: 'site-7.com', count: 2 });
});

test('tagged visits bound both label count and daily receipt growth', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = createHarness();
  onTestFinished(() => sqlite.close());
  env.STATS_ACCOUNT_ID = '123';
  const insert = sqlite.prepare(
    'INSERT INTO daily_campaigns(day,tag,views) VALUES(CURRENT_DATE,?,?)',
  );
  for (let i = 0; i < 100; i++) {
    insert.run(`tag${i}`, i === 0 ? 99900 : 1);
  }
  for (const tag of ['overflow', 'tag1', 'tag2']) {
    await countVisit(env, { tag, visit: crypto.randomUUID() });
  }
  assert.deepEqual(
    sqlite
      .prepare('SELECT tag FROM campaign_visits')
      .all()
      .map((row) => row.tag),
    ['tag1'],
  );
  assert.equal(
    sqlite.prepare('SELECT sum(views) AS views FROM daily_campaigns').get()?.views,
    100000,
  );
});

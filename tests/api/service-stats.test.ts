import { deleteAccount } from '../../src/server/models/users.js';
import infoWorker from '../../src/site/worker.js';
import { recordSiteMetric } from '../../src/server/http/arrivals.js';
import type { StatsEnv as Env } from '../../src/stats/server/env.js';
import dashboard from '../../src/stats/server/routes.js';
import { deriveClientHash } from '../../src/shared/password-kdf.js';
import * as z from 'zod';
import { expectReply, replies } from '../helpers/replies.js';
import { countVisit } from '../../src/server/models/campaign.js';
import { countReferrer, sourceDomain } from '../../src/server/models/referrers.js';
import { cloudflareStats } from '../../src/shared/cloudflare.js';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createHarness } from '../auth-harness.js';
import { cookie, issueBrowserSession, tokenFrom } from '../support.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { readServiceStats } from '../../src/stats/server/reports.js';
import { Usage, pruneUsage } from '../../src/server/models/usage.js';
import { ensureUser } from '../helpers/accounts.js';
import { serviceStats } from '../../src/shared/stats.js';
import { Calendar } from '../../src/server/use-cases/calendar.js';

const statsOrigin = 'https://stats.ritm.test';
function reportRequest(env: Env) {
  return (
    path: string,
    {
      cookie,
      headers,
      data,
    }: { cookie?: string; headers?: Record<string, string>; data?: unknown } = {},
  ) =>
    dashboard.fetch(
      new Request(statsOrigin + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: {
          Origin: statsOrigin,
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
      env,
    );
}
async function telegramDashboard(env: Env, sender: string) {
  const request = reportRequest(env);
  const start = await request('/api/auth/request', { data: {} });
  const { botUrl } = await expectReply(start, replies.login, 201);
  const challenge = new URL(botUrl).searchParams.get('start')?.slice(5) ?? '';
  const inspected = await inspectTelegramAuth(env, challenge, sender);
  assert.equal(inspected.metadata.dashboard, 'stats.ritm.test');
  await decideTelegramAuth(env, challenge, sender, 'approve');
  const session = cookie(start);
  const claimed = await request('/api/auth/status', { cookie: session });
  assert.deepEqual(await claimed.json(), { status: 'approved' });
  assert.notEqual(cookie(claimed), session);
  return cookie(claimed);
}
async function dashboardSignIn(env: Env, email: string, password: string) {
  const request = reportRequest(env);
  const init = await request('/api/auth/password-init', { data: { email } });
  const { salt } = z.object({ salt: z.string() }).parse(await init.json());
  const clientHash = await deriveClientHash(password, salt);
  return request('/api/auth/login', { data: { email, clientHash } });
}

test('preview reports follow the linked tester across account resets and share app sign-out', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  const other = await loginWithTelegram('422');
  const stats: Env = {
    ...env,
    DEPLOY_ENV: 'preview',
    PREVIEW_ALLOWED_EMAIL_DOMAIN: 'daymerit.example',
    TELEGRAM_ADMIN_USER_ID: '421',
    STATS_ACCOUNT_ID: other.user.id,
    COLLECT_USAGE: 'true',
  };
  const report = reportRequest(stats);
  sqlite.exec("INSERT OR REPLACE INTO preview_release VALUES(1,'current')");
  assert.equal((await report('/api/stats')).status, 409);
  const owner = await loginWithTelegram('421');
  const admin = {
    cookie: await telegramDashboard({ ...stats, PREVIEW_GENERATION: 'current' }, '421'),
  };
  await new Usage(stats, owner.user.id, 'web').record('read');
  const data = await expectReply(await report('/api/stats', admin), serviceStats);
  assert.equal(data.active, 1);
  assert.equal(data.totals.find((item) => item.channel === 'web')?.readers, 1);
  await request('/api/auth/logout', { method: 'POST', cookie: owner.sessionCookie });
  assert.equal((await report('/api/stats', admin)).status, 401);
  const renewed = {
    cookie: await telegramDashboard({ ...stats, PREVIEW_GENERATION: 'current' }, '421'),
  };
  sqlite.exec(
    "DELETE FROM linked_accounts WHERE provider_id='421'; UPDATE preview_release SET generation='next'",
  );
  assert.equal((await report('/api/stats', renewed)).status, 409);
  const next = await loginWithTelegram('421');
  assert.notEqual(next.user.id, owner.user.id);
  const current = {
    cookie: await telegramDashboard({ ...stats, PREVIEW_GENERATION: 'next' }, '421'),
  };
  assert.equal((await report('/api/stats', current)).status, 200);
  assert.equal((await report('/api/stats', renewed)).status, 404);
});

test('the dashboard owns its sessions, verifies each report, and rejects app cookies even under the admin name', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, registerEmailAccount, linkTelegramToAccount } = createHarness();
  onTestFinished(() => sqlite.close());
  const owner = await registerEmailAccount('owner@daymerit.example', 'owner-report-password-123');
  await registerEmailAccount('someone@daymerit.example', 'other-report-password-123');
  const stats: Env = { ...env, STATS_ACCOUNT_ID: owner.user.id };
  const reports = async (cookie: string, status: number) => {
    for (const path of ['/api/stats', '/api/stats/cloudflare']) {
      assert.equal((await reportRequest(stats)(path, { cookie })).status, status);
      assert.equal((await request(path, { cookie: owner.sessionCookie })).status, 404);
    }
  };
  const failed = await dashboardSignIn(
    stats,
    'someone@daymerit.example',
    'other-report-password-123',
  );
  assert.equal(failed.status, 401);
  assert.equal(failed.headers.has('Set-Cookie'), false);
  sqlite
    .prepare('UPDATE account_emails SET verified_at=NULL WHERE email=?')
    .run('someone@daymerit.example');
  const unverified = await dashboardSignIn(
    stats,
    'someone@daymerit.example',
    'other-report-password-123',
  );
  assert.equal(unverified.status, 401);
  assert.equal(unverified.headers.has('Set-Cookie'), false);
  assert.deepEqual(await unverified.json(), await failed.json());
  const signIn = await dashboardSignIn(
    stats,
    'owner@daymerit.example',
    'owner-report-password-123',
  );
  assert.equal(signIn.status, 200);
  const setCookie = signIn.headers.get('Set-Cookie') ?? '';
  for (const flag of ['Secure', 'HttpOnly', 'Path=/', 'SameSite=Strict']) {
    assert.ok(setCookie.includes(flag));
  }
  assert.doesNotMatch(setCookie, /Domain=/i);
  assert.match(setCookie, /Max-Age=43200/);
  const admin = cookie(signIn);
  await reports(owner.sessionCookie.replace('__Host-daymerit', '__Host-daymerit_stats'), 401);
  const replay = admin.replace('__Host-daymerit_stats', 'ritm_browser');
  assert.equal((await request('/api/profile', { cookie: replay })).status, 401);
  await request('/api/auth/logout', { cookie: replay, method: 'POST' });
  await reports(admin, 200);
  await linkTelegramToAccount(owner.sessionCookie, '421');
  const telegram = await telegramDashboard(stats, '421');
  await reports(telegram, 200);
  stats.STATS_ACCOUNT_ID = '421';
  await reports(telegram, 404);
  stats.STATS_ACCOUNT_ID = owner.user.id;
  sqlite.prepare("DELETE FROM linked_accounts WHERE provider_id='421'").run();
  await reports(telegram, 404);
  await reports(admin, 200);
  stats.DEPLOY_ENV = 'preview';
  await reports(admin, 404);
  stats.DEPLOY_ENV = 'production';
  const pending = await reportRequest(stats)('/api/auth/request', { data: {} });
  assert.equal(pending.status, 201);
  await reportRequest(stats)('/api/auth/logout', { cookie: admin, data: {} });
  const cancelled = await reportRequest(stats)('/api/auth/status', { cookie: cookie(pending) });
  assert.deepEqual(await cancelled.json(), { status: 'expired' });
  await reports(admin, 401);
  assert.equal((await request('/api/profile', { cookie: owner.sessionCookie })).status, 401);
  await reports(telegram, 401);
  const app = cookie(
    await request('/api/auth/login', {
      method: 'POST',
      data: { email: 'owner@daymerit.example', password: 'owner-report-password-123' },
    }),
  );
  const renewed = cookie(
    await dashboardSignIn(stats, 'owner@daymerit.example', 'owner-report-password-123'),
  );
  await request('/api/auth/logout', { method: 'POST', cookie: app });
  await reports(renewed, 401);
});

test('stats require a live link for Telegram sign-in, exclude non-calendar activity and deduplicate accounts', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  const path = '/api/stats';
  const owner = await loginWithTelegram('421');
  const statsEnv: Env = { ...env, STATS_ACCOUNT_ID: owner.user.id };
  env.COLLECT_USAGE = 'true';
  const report = reportRequest(statsEnv);
  assert.equal((await report(path)).status, 401);
  const admin = { cookie: await telegramDashboard(statsEnv, '421') };
  const auth = { cookie: owner.sessionCookie };
  const stranger = await loginWithTelegram('422');
  await assert.rejects(telegramDashboard(statsEnv, '422'), /Route not found/);
  assert.equal((await report(path, { cookie: stranger.sessionCookie })).status, 401);
  const unverified = await issueBrowserSession(
    { ...env, dashboard: { owner: owner.user.id } },
    owner.user.id,
    'email',
  );
  assert.equal(
    (await report(path, { cookie: unverified.replace('ritm_browser', '__Host-daymerit_stats') }))
      .status,
    403,
  );
  assert.equal(
    (await report(path, { ...admin, headers: { Origin: 'https://other.test' } })).status,
    403,
  );
  const profile = await request('/api/profile', auth);
  assert.equal(Object.hasOwn(await expectReply(profile, z.looseObject({})), 'service'), false);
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
        "INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,password_scheme) VALUES (?,?,'fake','fake',1,'pbkdf2-hmac-v1')",
      )
      .run(user.id, `fixture-${i}@daymerit.example`);
    await new Usage(env, user.id, 'telegram').record('cost', amount * 1e10);
  }
  await new Usage(env, 'private-0', 'shortcuts').record('cost', 4e10);
  const orphan = await ensureUser(env, 'orphan');
  const orphanUsage = new Usage(env, orphan.id, 'telegram');
  await orphanUsage.record('cost', 99e10);
  await orphanUsage.record('read');
  const response = await report(path, admin);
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
  assert.doesNotMatch(JSON.stringify(stats), /private|acct_|tested/i);
  sqlite.exec("DELETE FROM linked_accounts WHERE provider_id='421'");
  assert.equal((await report(path, admin)).status, 404);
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
  env.COLLECT_USAGE = 'true';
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
    const challenge = new URL((await expectReply(start, replies.login, 201)).botUrl).searchParams
      .get('start')!
      .slice(5);
    const inspection = await inspectTelegramAuth(env, challenge, id);
    assert.equal(inspection.metadata.visit, undefined);
    await decideTelegramAuth(env, challenge, id, 'approve');
    const status = await request('/api/auth/status', { cookie: cookie(start) });
    assert.equal(status.status, 200);
    const body = await expectReply(status, replies.status);
    if (body.status === 'agreement') {
      const { agreementId } = await expectReply(
        await request('/api/auth/options', { cookie: cookie(start) }),
        replies.options,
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
  const campaign = { tag: 'newsletter', visit: crypto.randomUUID() };
  const landing = await rawPost('/api/visit', { ...campaign, landing: true });
  assert.equal(landing.status, 204);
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
    {
      tag: 'newsletter',
      views: 1,
      signups: 1,
      steps: { landing: 1, started: 1, email: 1, signup: 1 },
    },
    { tag: 'returning', views: 1, signups: 0 },
  ]);
});

test('rolling reports deduplicate users per channel, include boundary dates and exclude older conversions', async ({
  onTestFinished,
}) => {
  const { env, sqlite, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  const owner = await loginWithTelegram('221');
  const scope = { ...env, STATS_ACCOUNT_ID: owner.user.id };
  const report = reportRequest(scope);
  const admin = await telegramDashboard(scope, '221');
  const second = await loginWithTelegram('222');
  const third = await loginWithTelegram('223');
  sqlite
    .prepare(
      `INSERT INTO daily_usage(day,user_id,channel,did_read,additions,usd_ticks) VALUES
 (CURRENT_DATE,?,'web',1,1,10000000000),
 (date('now','-6 days'),?,'web',1,2,10000000000),
 (date('now','-6 days'),?,'telegram',1,0,10000000000),
 (date('now','-7 days'),?,'web',0,1,30000000000),
 (date('now','-30 days'),?,'web',0,1,40000000000)`,
    )
    .run(owner.user.id, owner.user.id, second.user.id, third.user.id, third.user.id);
  sqlite.exec(`INSERT INTO daily_campaigns VALUES(date('now','-7 days'),'news',3,1)`);
  const query = async (days: string) =>
    serviceStats.parse(await (await report(`/api/stats?days=${days}`, { cookie: admin })).json());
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
  assert.equal((await report('/api/stats?days=90', { cookie: admin })).status, 400);
});

test('Cloudflare is isolated from unauthorized sessions, other resources and partial GraphQL failures', async ({
  onTestFinished,
}) => {
  const { env, sqlite, loginWithTelegram } = createHarness();
  onTestFinished(() => sqlite.close());
  const path = '/api/stats/cloudflare?days=7';
  const owner = await loginWithTelegram('421');
  const scope: Env = { ...env, STATS_ACCOUNT_ID: owner.user.id };
  const request = reportRequest(scope);
  const other = await loginWithTelegram('422');
  const auth = { cookie: await telegramDashboard(scope, '421') };
  const disabled = await request(path, auth);
  assert.equal(cloudflareStats.parse(await disabled.json()).configured, false);
  const calls: string[] = [];
  let redirect = false;
  Object.assign(scope, {
    CF_ANALYTICS_API_TOKEN: 'server-only',
    CF_ANALYTICS_ACCOUNT_ID: 'account-only',
    CF_ANALYTICS_WORKER: 'worker-only',
    CF_ANALYTICS_DATABASE_ID: 'db-only',
  });
  scope.analyticsFetch = async (url, options) => {
    if (
      url !== 'https://api.cloudflare.com/client/v4/graphql' ||
      options?.redirect !== 'manual' ||
      new Headers(options?.headers).get('Authorization') !== 'Bearer server-only' ||
      typeof options?.body !== 'string'
    ) {
      throw Error('Invalid request');
    }
    const query = options.body;
    const body = z
      .object({ query: z.string(), variables: z.record(z.string(), z.string()) })
      .parse(JSON.parse(query));
    assert.doesNotMatch(body.query, /account-only|worker-only|db-only/);
    assert.ok(body.variables.start && body.variables.end);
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
  assert.equal((await request(path, { cookie: other.sessionCookie })).status, 401);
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
  scope.CF_ANALYTICS_API_TOKEN = 'disabled';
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

function visitInfo(env: Env, path: string, init?: RequestInit) {
  return infoWorker.fetch(new Request(new URL(path, 'https://info.ritm.test'), init), {
    ASSETS: env.ASSETS,
    RL_SITE_METRICS: { limit: async () => ({ success: true }) },
    METRICS: { record: (ip, metric) => recordSiteMetric(env, ip, metric) },
  });
}
test('landing counts only network document loads and stores no path, IP or subdomain', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = createHarness();
  onTestFinished(() => sqlite.close());
  env.PUBLIC_URL = 'https://ritm.test';
  const headers = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
  const landing = (referer: string) =>
    visitInfo(env, '/?utm=ad', { headers: { ...headers, Referer: referer } });
  await landing('https://example.com');
  env.COLLECT_USAGE = 'true';
  await visitInfo(env, '/');
  await visitInfo(env, '/', { headers: { ...headers, 'Sec-Purpose': 'prefetch' } });
  await visitInfo(env, '/', { headers, method: 'HEAD' });
  assert.equal((await readServiceStats(env)).referrers.total, 0);
  await landing('https://sensitive.blog.example.co.uk/private?secret=hidden');
  await landing('https://example.co.uk/');
  await landing('https://ritm.test/settings');
  await landing('http://127.0.0.1:8080/');
  await landing('bad');
  await visitInfo(env, '/', { headers });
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
  env.COLLECT_USAGE = 'true';
  const headers = {
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Dest': 'document',
    Referer: 'https://blog.example.org/article',
  };
  await visitInfo(env, '/', { headers });
  await visitInfo(env, '/?from=app', { headers });
  for (const url of ['/?utm=ad', '/rubric', '/connections/siri/ios']) {
    await request(url, { headers });
  }
  for (const url of [
    '/?from=info',
    '/?utm=ad&visit=receipt',
    '/?oauth=secret',
    '/?email=secret',
    '/stats',
  ]) {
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
  env.COLLECT_USAGE = 'true';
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

test('expiry and account removal end both app and dashboard access', async ({ onTestFinished }) => {
  const { env, sqlite, request, registerEmailAccount } = createHarness();
  onTestFinished(() => sqlite.close());
  const email = 'expires@daymerit.example';
  const password = 'expiry-example-password';
  const owner = await registerEmailAccount(email, password);
  const stats: Env = { ...env, STATS_ACCOUNT_ID: owner.user.id };
  const login = async () => cookie(await dashboardSignIn(stats, email, password));
  const status = async (value: string) =>
    (await reportRequest(stats)('/api/stats', { cookie: value })).status;
  const admin = await login();
  assert.equal(await status(admin), 200);
  sqlite
    .prepare("UPDATE browser_sessions SET expires_at=? WHERE application='stats'")
    .run(Date.now() - 1);
  assert.equal(await status(admin), 401);
  assert.equal((await request('/api/profile', { cookie: owner.sessionCookie })).status, 200);
  const renewed = await login();
  assert.equal(await status(renewed), 200);
  await deleteAccount(env, owner.user.id);
  assert.equal(await status(renewed), 401);
  assert.equal((await request('/api/profile', { cookie: owner.sessionCookie })).status, 401);
  assert.equal(
    sqlite.prepare('SELECT count(*) n FROM browser_sessions WHERE user_id=?').get(owner.user.id)?.n,
    0,
  );
});

test('one source can add five labels per kind per day without blocking established labels', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = createHarness();
  onTestFinished(() => sqlite.close());
  env.COLLECT_USAGE = 'true';
  for (const n of [1, 2, 3, 4, 5, 6, 1]) {
    await recordSiteMetric(env, '192.0.2.1', {
      kind: 'campaign',
      visit: { tag: `news${n}`, visit: crypto.randomUUID() },
    });
    await recordSiteMetric(env, '192.0.2.1', { kind: 'arrival', referrer: `https://news${n}.com` });
  }
  assert.equal(
    sqlite.prepare("SELECT views FROM daily_campaigns WHERE tag='news1'").get()?.views,
    2,
  );
  assert.equal(
    sqlite.prepare("SELECT views FROM daily_campaigns WHERE tag='news6'").get(),
    undefined,
  );
  assert.equal(
    sqlite.prepare("SELECT hits FROM daily_referrers WHERE source='Other'").get()?.hits,
    1,
  );
  assert.equal(
    sqlite.prepare("SELECT hits FROM daily_referrers WHERE source='news1.com'").get()?.hits,
    2,
  );
  await recordSiteMetric(env, '192.0.2.2', {
    kind: 'campaign',
    visit: { tag: 'news6', visit: crypto.randomUUID() },
  });
  assert.equal(
    sqlite.prepare("SELECT views FROM daily_campaigns WHERE tag='news6'").get()?.views,
    1,
  );
});

test('campaign steps count visits, not clicks, and cannot create visits or server milestones', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = createHarness();
  onTestFinished(() => sqlite.close());
  env.COLLECT_USAGE = 'true';
  const visit = { tag: 'br', visit: crypto.randomUUID() };
  const update = (steps: string[]) => countVisit(env, { ...visit, steps });
  const campaigns = async () => (await readServiceStats(env, '1')).campaigns;
  await update(['click']);
  assert.deepEqual(await campaigns(), []);
  await countVisit(env, { ...visit, landing: true });
  await countVisit(env, { ...visit, landing: true });
  await countVisit(env, { tag: 'br', visit: crypto.randomUUID() });
  await Promise.all([update(['scroll', 'depth25', 'scroll']), update(['click', 'hero'])]);
  await update(['scroll', 'depth25']);
  await update(['signup', 'started', 'approved']);
  await update(['text from a form']);
  await countVisit(env, { ...visit, tag: 'other', steps: ['click'] });
  env.COLLECT_USAGE = 'false';
  await update(['faq']);
  env.COLLECT_USAGE = 'true';
  sqlite.exec('UPDATE campaign_visits SET expires_at=0');
  await update(['demo']);
  const expected = [
    {
      tag: 'br',
      views: 2,
      signups: 0,
      steps: { landing: 1, engaged: 1, scroll: 1, depth25: 1, click: 1, hero: 1 },
    },
  ];
  assert.deepEqual(await campaigns(), expected);
  await pruneUsage(env);
  assert.deepEqual(await campaigns(), expected);
  sqlite.exec("DELETE FROM daily_campaigns WHERE tag='br'");
  assert.equal(sqlite.prepare('SELECT * FROM daily_campaign_steps').get(), undefined);
});

test('step bursts cannot use the shared visit budget for the next arrival', async ({
  onTestFinished,
}) => {
  const { env, sqlite, rawPost } = createHarness();
  onTestFinished(() => sqlite.close());
  env.COLLECT_USAGE = 'true';
  const visit = { tag: 'shared', visit: crypto.randomUUID(), landing: true } as const;
  const send = () => rawPost('/api/visit', { ...visit, visit: crypto.randomUUID() });
  await recordSiteMetric(env, null, { kind: 'campaign', visit });
  for (let i = 0; i < 60; i++) {
    await recordSiteMetric(env, null, { kind: 'campaign', visit: { ...visit, steps: ['scroll'] } });
    const batch = await rawPost('/api/visit', { ...visit, steps: ['click'] });
    assert.equal(batch.status, 204);
  }
  const overflow = await rawPost('/api/visit', { ...visit, steps: ['hero'] });
  assert.equal(overflow.status, 429);
  assert.equal((await send()).status, 204);
  await recordSiteMetric(env, null, {
    kind: 'campaign',
    visit: { ...visit, visit: crypto.randomUUID() },
  });
  assert.equal(
    sqlite.prepare("SELECT views FROM daily_campaigns WHERE tag='shared'").get()?.views,
    3,
  );
});

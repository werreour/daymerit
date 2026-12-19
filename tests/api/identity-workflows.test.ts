import { pendingChangeSchema } from '../../src/shared/account-api.js';
import { expectReply, replies } from '../helpers/replies.js';
import { confirmBotMerge } from '../auth-harness.js';
import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { deriveClientHash } from '../../src/shared/password-kdf.js';
import { enforceAuthLoginLimits } from '../../src/server/http/middlewares/rate-limit.js';
import { acceptBotRegistration } from '../../src/server/models/users.js';
import { consumeMail, recoverMail } from '../../src/server/use-cases/auth/mail-queue.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { createHarness, interceptNextBatch } from '../auth-harness.js';
import { cookie, tokenFrom } from '../support.js';

const email = 'person@example.test';
const password = 'fresh-test-password-123';
const forgot = '/api/auth/forgot-password';
const renew = '/api/account/reauth';
const shortcut = '/api/account/shortcut';
const change = '/api/account/email/change';
const post = { method: 'POST' };
const register = '/api/auth/register';
const clocks = () => {
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  return (seconds: number) => clock.mockReturnValue(start + seconds * 1000);
};
function openFixture() {
  const harness = createHarness();
  const jobs: { id: string; generation: string }[] = [];
  const attachQueue = () => {
    harness.env.MAIL_QUEUE = {
      async send(payload) {
        jobs.push(payload);
        return { metadata: { metrics: { backlogCount: jobs.length, backlogBytes: 0 } } };
      },
    };
  };
  return { ...harness, jobs, attachQueue };
}
afterEach(() => {
  vi.restoreAllMocks();
});

test('stale sessions require same-account password verification for sensitive actions', async ({
  onTestFinished,
}) => {
  const advance = clocks();
  const { sqlite, request, registerEmailAccount } = openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie, user } = await registerEmailAccount(email, password);
  const options = { ...post, cookie: sessionCookie, data: {} };
  advance(901);
  for (const [method, path] of [
    ['POST', shortcut],
    ['POST', '/api/account/telegram'],
    ['POST', change],
    ['POST', '/api/account/email'],
    ['DELETE', '/api/account/email'],
    ['DELETE', '/api/account/telegram'],
    ['DELETE', '/api/account'],
  ] as const) {
    const response = await request(path, { ...options, method });
    assert.equal(response.status, 401);
    assert.partialDeepStrictEqual(await response.json(), { code: 'RECENT_AUTH_REQUIRED' });
  }
  const challenge = await expectReply(await request(renew, options), replies.salt, 202);
  const wrong = await request(renew, { ...options, data: { clientHash: '0'.repeat(64) } });
  assert.equal(wrong.status, 401);
  assert.equal((await request(shortcut, options)).status, 401);
  const clientHash = await deriveClientHash(password, challenge.salt);
  const proof = await request(renew, { ...options, data: { clientHash } });
  assert.equal(proof.status, 200);
  assert.equal(proof.headers.get('Set-Cookie'), null);
  assert.equal((await request(shortcut, options)).status, 200);
  assert.equal(
    (await expectReply(await request('/api/profile', { cookie: sessionCookie }), replies.profile))
      .id,
    user.id,
  );
});

test('Telegram renewal binds the linked identity and browser and cannot be replayed', async ({
  onTestFinished,
}) => {
  const advance = clocks();
  const { env, sqlite, request, loginWithTelegram } = openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await loginWithTelegram('1122');
  const options = { ...post, cookie: sessionCookie, data: {} };
  advance(902);
  const queries = vi.spyOn(env.DB, 'prepare');
  const { challenge } = await expectReply(await request(renew, options), replies.challenge, 202);
  const reads = queries.mock.calls.filter(([sql]) => /from ["`]?linked_accounts/i.test(sql));
  queries.mockRestore();
  assert.equal(reads.length, 1);
  assert.equal((await inspectTelegramAuth(env, challenge, '1122')).purpose, 'reauth');
  await assert.rejects(decideTelegramAuth(env, challenge, '1133', 'approve'), { status: 409 });
  assert.equal((await request(shortcut, options)).status, 401);
  await decideTelegramAuth(env, challenge, '1122', 'approve');
  const status = await expectReply(
    await request(`${renew}/status?challenge=${challenge}`, { cookie: sessionCookie }),
    replies.status,
  );
  assert.equal(status.status, 'approved');
  assert.equal((await request(shortcut, options)).status, 200);
  await assert.rejects(decideTelegramAuth(env, challenge, '1122', 'approve'), { status: 409 });
  const second = await expectReply(await request(renew, options), replies.challenge, 202);
  await request('/api/auth/logout', options);
  await assert.rejects(decideTelegramAuth(env, second.challenge, '1122', 'approve'));
});

test('approval is bound to the exact target and session, expires and can only be used once', async ({
  onTestFinished,
}) => {
  const advance = clocks();
  const { sqlite, request, registerEmailAccount, emailApproval, resetRateLimits, emails } =
    openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await registerEmailAccount(email, password);
  const other = cookie(await request('/api/auth/login', { ...post, data: { email, password } }));
  const target = 'next@example.test';
  const options = { ...post, cookie: sessionCookie, data: { email: target } };
  resetRateLimits();
  const expired = await emailApproval(change, options);
  advance(601);
  assert.equal((await request(change, { ...options, headers: expired })).status, 410);
  const headers = await emailApproval(change, options);
  assert.equal((await request(change, { ...options, headers, cookie: other })).status, 410);
  assert.equal(
    (await request(change, { ...options, headers, data: { email: 'other@example.test' } })).status,
    410,
  );
  assert.equal((await request(change, { ...options, headers })).status, 202);
  assert.equal((await request(change, { ...options, headers })).status, 410);
  assert.equal(emails.at(-1)?.to, target);
  assert.equal(sqlite.prepare('SELECT email FROM account_emails').get()?.email, email);
  const token = tokenFrom(emails.at(-1)?.text ?? '');
  const finish = () => request('/api/auth/email/complete', { ...options, data: { token } });
  assert.equal((await finish()).status, 200);
  assert.equal(sqlite.prepare('SELECT email FROM account_emails').get()?.email, target);
  assert.equal(emails.at(-1)?.to, email);
  assert.match(emails.at(-1)?.text ?? '', /was changed/);
  assert.equal((await finish()).status, 410);
});

test('old address approval and queued new address verification cannot be separated by a queue outage', async ({
  onTestFinished,
}) => {
  const {
    env,
    sqlite,
    request,
    registerEmailAccount,
    emailApproval,
    resetRateLimits,
    emails,
    attachQueue,
    jobs,
  } = openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await registerEmailAccount(email, password);
  resetRateLimits();
  const target = 'next@example.test';
  const options = { ...post, cookie: sessionCookie, data: { email: target } };
  const headers = await emailApproval(change, options);
  env.MAIL_QUEUE = {
    async send() {
      throw Error('mock outage');
    },
  };
  assert.equal((await request(change, { ...options, headers })).status, 202);
  assert.equal((await request(change, { ...options, headers })).status, 410);
  attachQueue();
  await recoverMail(env);
  assert.equal(jobs.length, 1);
  await consumeMail(env, jobs[0]);
  assert.equal(emails.at(-1)?.to, target);
  assert.equal(sqlite.prepare('SELECT email FROM account_emails').get()?.email, email);
});

test('approval attempts are bounded even when submitted concurrently', async ({
  onTestFinished,
}) => {
  const { sqlite, request, registerEmailAccount, emailApproval, resetRateLimits } = openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await registerEmailAccount(email, password);
  resetRateLimits();
  const options = { ...post, cookie: sessionCookie, data: { email: 'next@example.test' } };
  const headers = await emailApproval(change, options);
  const guesses = await Promise.all(
    Array.from({ length: 8 }, () =>
      request(change, { ...options, headers: { ...headers, 'Daymerit-Code': 'wrong' } }),
    ),
  );
  assert.equal(guesses.filter((response) => response.status === 400).length, 4);
  assert.equal(guesses.filter((response) => response.status === 410).length, 4);
  assert.equal(sqlite.prepare('SELECT attempts FROM identity_approvals').get()?.attempts, 5);
  assert.equal((await request(change, { ...options, headers })).status, 410);
});

test('reset admission is atomic and independent from valid completion, even when login is exhausted', async ({
  onTestFinished,
}) => {
  const advance = clocks();
  const { env, sqlite, request, registerEmailAccount, emails, resetRateLimits } = openFixture();
  onTestFinished(() => sqlite.close());
  await registerEmailAccount(email, password);
  resetRateLimits();
  const reset = () => request(forgot, { ...post, data: { email: 'PERSON@Example.test' } });
  const burst = await Promise.all([reset(), reset()]);
  assert.deepEqual(burst.map((value) => value.status).sort(), [202, 429]);
  advance(179);
  assert.equal((await reset()).status, 429);
  for (let i = 1; i <= 4; i++) {
    advance(i * 180);
    assert.equal((await reset()).status, 202);
  }
  advance(900);
  assert.equal((await reset()).status, 429);
  const login = (network: number, address = email) =>
    enforceAuthLoginLimits(
      new Request('https://ritm.test', { headers: { 'CF-Connecting-IP': `203.0.113.${network}` } }),
      env,
      address,
    );
  for (let network = 1; network <= 3; network++) {
    for (let i = 0; i < 10; i++) {
      await login(network);
    }
    await assert.rejects(login(network), { status: 429 });
  }
  await assert.rejects(login(4), { status: 429 });
  for (let i = 1; i <= 30; i++) {
    await login(1, `other${i}@example.test`);
  }
  await assert.rejects(login(1, 'final@example.test'), { status: 429 });
  const token = tokenFrom(emails.at(-1)?.text ?? '');
  const completion = await request('/api/auth/email/complete', {
    ...post,
    data: { token, password: 'updated-password-123' },
  });
  assert.equal(completion.status, 200);
});

test('Shortcuts credentials block adoption before and during the atomic account move', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, registerEmailAccount } = openFixture();
  onTestFinished(() => sqlite.close());
  await acceptBotRegistration(env, '504', 'en');
  const { sessionCookie, user } = await registerEmailAccount(email, password);
  const { challenge } = await expectReply(
    await request('/api/account/telegram', { ...post, cookie: sessionCookie, data: {} }),
    replies.challenge,
  );
  await inspectTelegramAuth(env, challenge, '504');
  const insert = () =>
    sqlite
      .prepare('INSERT INTO shortcut_tokens(user_id,token_hash,created_at) VALUES(?,?,1)')
      .run(user.id, 'protected');
  insert();
  const approve = () => confirmBotMerge(env, '504');
  assert.match(await approve(), /expired/);
  sqlite.exec('DELETE FROM shortcut_tokens');
  const batch = env.DB.batch.bind(env.DB);
  env.DB.batch = async <T>(statements: D1PreparedStatement[]) => {
    env.DB.batch = batch;
    insert();
    return batch<T>(statements);
  };
  assert.match(await approve(), /expired/);
  assert.equal(sqlite.prepare('SELECT user_id FROM shortcut_tokens').get()?.user_id, user.id);
  assert.equal(sqlite.prepare('SELECT user_id FROM account_emails').get()?.user_id, user.id);
});

test('public email admission always hands off an opaque work ID before resolving delivery eligibility', async ({
  onTestFinished,
}) => {
  const { sqlite, env, request, registerEmailAccount, emails, jobs, attachQueue, resetRateLimits } =
    openFixture();
  onTestFinished(() => sqlite.close());
  await registerEmailAccount(email, password);
  resetRateLimits();
  emails.length = 0;
  attachQueue();
  for (const recipient of [email, 'missing@example.test']) {
    const reply = await request(forgot, { ...post, data: { email: recipient } });
    assert.equal(reply.status, 202);
    assert.deepEqual(await reply.json(), { status: 'check_email' });
  }
  assert.equal(emails.length, 0);
  assert.equal(jobs.length, 2);
  assert.deepEqual(Object.keys(jobs[0] ?? {}).sort(), ['generation', 'id']);
  await consumeMail(env, jobs[1]);
  await consumeMail(env, { ...jobs[0], generation: 'retired' });
  assert.equal(emails.length, 0);
  await consumeMail(env, jobs[0]);
  await consumeMail(env, jobs[0]);
  assert.equal(emails.length, 1);
  assert.equal(emails[0]?.to, email);
  assert.equal(sqlite.prepare('SELECT id FROM mail_jobs').get(), undefined);
  env.MAIL_QUEUE = {
    async send() {
      throw Error('offline');
    },
  };
  resetRateLimits();
  for (const recipient of [email, 'missing@example.test']) {
    const failure = await request(forgot, { ...post, data: { email: recipient } });
    assert.equal(failure.status, 503);
    assert.deepEqual(await failure.json(), {
      code: 'MAIL_SEND_FAILED',
      error: 'Could not send email. Please try again.',
    });
  }
  assert.equal(sqlite.prepare('SELECT id FROM mail_jobs').get(), undefined);
});

test('mail retries after stale claims, cleans unsent links, and bounds failures', async ({
  onTestFinished,
}) => {
  const { sqlite, env, request, jobs, attachQueue } = openFixture();
  onTestFinished(() => sqlite.close());
  attachQueue();
  let sent = 0;
  env.resendFetch = async () => {
    sent++;
    throw Error('rejected');
  };
  assert.equal((await request(register, { ...post, data: { email } })).status, 202);
  sqlite.exec('UPDATE mail_jobs SET lease_until=9999999999000');
  await assert.rejects(consumeMail(env, jobs[0]), /in progress/);
  sqlite.exec('UPDATE mail_jobs SET lease_until=0');
  for (let i = 0; i < 3; i++) {
    await assert.rejects(consumeMail(env, jobs[0]), /delivery failed/);
    assert.equal(sqlite.prepare('SELECT hash FROM email_challenges').get(), undefined);
  }
  await consumeMail(env, jobs[0]);
  assert.equal(sent, 3);
  assert.equal(sqlite.prepare('SELECT id FROM mail_jobs').get(), undefined);
});

test.for(['success', 'outage', 'rollback'] as const)(
  'deletion confirmation on %s is attempted once only after commit',
  async (scenario, { onTestFinished }) => {
    const { sqlite, env, request, registerEmailAccount, emails, jobs, attachQueue } = openFixture();
    onTestFinished(() => sqlite.close());
    const { sessionCookie } = await registerEmailAccount(email, password);
    emails.length = 0;
    attachQueue();
    const provider = env.resendFetch;
    assert.ok(provider);
    const calls: boolean[] = [];
    env.resendFetch = async (...args) => {
      calls.push(!sqlite.prepare('SELECT id FROM users').get());
      if (scenario === 'outage') {
        throw Error('offline');
      }
      return provider(...args);
    };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    if (scenario === 'rollback') {
      sqlite.exec(
        "CREATE TRIGGER reject_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'rollback'); END",
      );
    }
    const remove = () =>
      request('/api/account', {
        method: 'DELETE',
        cookie: sessionCookie,
        data: { confirmation: 'delete my account' },
      });
    const result = await remove();
    if (scenario === 'rollback') {
      assert.equal(result.status, 500);
      assert.ok(sqlite.prepare('SELECT id FROM users').get());
      assert.ok(sqlite.prepare('SELECT email FROM account_emails').get());
    } else {
      assert.equal(result.status, 200);
      assert.equal((await remove()).status, 401);
      assert.equal(sqlite.prepare('SELECT id FROM users').get(), undefined);
    }
    await recoverMail(env);
    assert.deepEqual(calls, scenario === 'rollback' ? [] : [true]);
    assert.equal(sqlite.prepare('SELECT id FROM mail_jobs').get(), undefined);
    assert.equal(jobs.length, 0);
    assert.equal(emails.length, scenario === 'success' ? 1 : 0);
    if (scenario === 'success') {
      assert.match(emails[0]?.text ?? '', /account was deleted/);
    }
  },
);

test('preview auth permits only the configured identity and rejects stale generation mail', async ({
  onTestFinished,
}) => {
  const { env, sqlite, request, jobs, emails, attachQueue } = openFixture();
  onTestFinished(() => sqlite.close());
  attachQueue();
  env.DEPLOY_ENV = 'preview';
  env.PREVIEW_GENERATION = 'preview-a';
  env.TELEGRAM_ADMIN_USER_ID = '501';
  sqlite.exec("INSERT INTO preview_release VALUES(1,'preview-a')");
  assert.equal((await request(register, { ...post, data: { email } })).status, 503);
  env.PREVIEW_ALLOWED_EMAIL_DOMAIN = '@EXAMPLE.TEST';
  for (const route of [register, forgot, '/api/auth/password-init', '/api/auth/login']) {
    const denied = await request(route, { ...post, data: { email: 'other@sub.example.test' } });
    assert.equal(denied.status, 400);
  }
  assert.equal(jobs.length, 0);
  assert.equal((await request(register, { ...post, data: { email } })).status, 202);
  sqlite.exec("UPDATE preview_release SET generation='preview-b'");
  await consumeMail(env, jobs[0]);
  assert.equal(emails.length, 0);
  sqlite.exec("UPDATE preview_release SET generation='preview-a'");
  await consumeMail(env, jobs[0]);
  assert.equal(emails[0]?.to, email);
  const complete = await request('/api/auth/email/complete', {
    ...post,
    data: { token: tokenFrom(emails[0]?.text ?? ''), password },
  });
  assert.equal(complete.status, 200);
  const options = {
    ...post,
    cookie: cookie(complete),
    data: { email: 'nonmember@unrelated.test' },
  };
  assert.equal((await request(change, options)).status, 400);
  const { challenge } = await expectReply(
    await request('/api/account/telegram', options),
    replies.challenge,
  );
  await assert.rejects(inspectTelegramAuth(env, challenge, '502'), { status: 403 });
  assert.equal((await inspectTelegramAuth(env, challenge, '501')).status, 'pending');
});

test('removal rechecks the approval in the same batch as the address and notification', async ({
  onTestFinished,
}) => {
  const {
    env,
    sqlite,
    request,
    registerEmailAccount,
    linkTelegramToAccount,
    resetRateLimits,
    emailApproval,
    emails,
  } = openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await registerEmailAccount(email, password);
  await linkTelegramToAccount(sessionCookie, '7215');
  resetRateLimits();
  const options = { method: 'DELETE', cookie: sessionCookie };
  const path = '/api/account/email';
  const headers = await emailApproval(path, options);
  const count = emails.length;
  const restore = interceptNextBatch(env, () =>
    sqlite.exec('UPDATE identity_approvals SET expires_at=0'),
  );
  onTestFinished(() => {
    restore();
  });
  const response = await request(path, { ...options, headers });
  assert.equal(response.status, 410);
  assert.equal(sqlite.prepare('SELECT email FROM account_emails').get()?.email, email);
  assert.equal(emails.length, count);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM mail_jobs WHERE kind='removed'").get()?.n,
    0,
  );
});

test('a throttled destination does not exhaust correct old-address approvals', async ({
  onTestFinished,
}) => {
  const advance = clocks();
  const { sqlite, request, registerEmailAccount, emailApproval, resetRateLimits } = openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await registerEmailAccount(email, password);
  resetRateLimits();
  const target = 'throttled@example.test';
  await request(forgot, { ...post, data: { email: target } });
  const options = { ...post, cookie: sessionCookie, data: { email: target } };
  const headers = await emailApproval(change, options);
  for (let i = 0; i < 5; i++) {
    assert.equal((await request(change, { ...options, headers })).status, 429);
  }
  assert.equal(sqlite.prepare('SELECT attempts FROM identity_approvals').get()?.attempts, 0);
  advance(61);
  assert.equal((await request(change, { ...options, headers })).status, 202);
});

test('verification proof limits are scoped to one link independently of login', async ({
  onTestFinished,
}) => {
  const advance = clocks();
  const { env, sqlite, request, registerEmailAccount, emails, resetRateLimits } = openFixture();
  onTestFinished(() => sqlite.close());
  await registerEmailAccount(email, password);
  sqlite.prepare('UPDATE account_emails SET verified_at=NULL WHERE email=?').run(email);
  resetRateLimits();
  const issue = async () => {
    assert.equal(
      (await request('/api/auth/resend', { ...post, data: { email, language: 'en' } })).status,
      202,
    );
    return tokenFrom(emails.at(-1)?.text ?? '');
  };
  const token = await issue();
  const attempt = () =>
    request('/api/auth/email/complete', { ...post, data: { token, clientHash: '0'.repeat(64) } });
  for (let i = 0; i < 10; i++) {
    assert.equal((await attempt()).status, 401);
  }
  assert.equal((await attempt()).status, 429);
  advance(61);
  const next = await issue();
  const login = () => enforceAuthLoginLimits(new Request('https://ritm.test'), env, email);
  for (let i = 0; i < 10; i++) {
    await login();
  }
  await assert.rejects(login(), { status: 429 });
  assert.equal(
    (await request('/api/auth/email/complete', { ...post, data: { token: next, password } }))
      .status,
    200,
  );
});

test('invalid Telegram proof metadata refuses renewal without a server error', async ({
  onTestFinished,
}) => {
  const advance = clocks();
  const { env, sqlite, request, loginWithTelegram } = openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await loginWithTelegram('1133');
  advance(902);
  const options = { ...post, cookie: sessionCookie, data: {} };
  const { challenge } = await expectReply(await request(renew, options), replies.challenge, 202);
  await inspectTelegramAuth(env, challenge, '1133');
  assert.throws(
    () => sqlite.exec("UPDATE auth_requests SET metadata='{' WHERE purpose='reauth'"),
    /CHECK/,
  );
  for (const metadata of ['{}', '{"session":42}']) {
    sqlite.prepare("UPDATE auth_requests SET metadata=? WHERE purpose='reauth'").run(metadata);
    await assert.rejects(decideTelegramAuth(env, challenge, '1133', 'approve'), { status: 409 });
  }
  assert.equal((await request(shortcut, options)).status, 401);
});

test('opening a change link is read-only and concurrent code and link proofs send one verification', async ({
  onTestFinished,
}) => {
  const { sqlite, emails, request, resetRateLimits, registerEmailAccount, emailApproval } =
    openFixture();
  onTestFinished(() => sqlite.close());
  const { sessionCookie } = await registerEmailAccount(email, password);
  const other = cookie(await request('/api/auth/login', { ...post, data: { email, password } }));
  const target = 'next@example.test';
  const options = { ...post, cookie: sessionCookie, data: { email: target } };
  resetRateLimits();
  const code = await emailApproval(change, options);
  const message = emails.at(-1);
  assert.equal(message?.to, email);
  const proof = message?.text.match(/#change=([a-f0-9-]+)\.([a-f0-9]{43})\s/);
  assert.ok(proof?.[2]);
  const challenge = code['Daymerit-Approval'];
  assert.equal(proof[1], challenge);
  const link = { 'Daymerit-Approval': challenge, 'Daymerit-Code': proof[2] };
  const inspect = (session: string) =>
    request(`${change}/pending`, { ...post, cookie: session, data: { challenge } });
  assert.equal((await inspect(other)).status, 410);
  assert.equal((await request(change, { ...options, cookie: other, headers: link })).status, 410);
  for (let i = 0; i < 2; i++) {
    const pending = await inspect(sessionCookie);
    assert.equal(pending.status, 200);
    assert.equal(pendingChangeSchema.parse(await pending.json()).target, target);
  }
  assert.equal(sqlite.prepare('SELECT attempts FROM identity_approvals').get()?.attempts, 0);
  assert.equal(emails.filter((mail) => mail.to === target).length, 0);
  const submit = (headers: Record<string, string>) => request(change, { ...options, headers });
  const responses = await Promise.all([submit(link), submit(code)]);
  // The loser can hit the destination cooldown before observing consumption.
  assert.equal(responses.filter((r) => r.status === 202).length, 1);
  assert.ok(responses.some((r) => r.status === 410 || r.status === 429));
  resetRateLimits();
  assert.equal((await submit(link)).status, 410);
  assert.equal((await submit(code)).status, 410);
  assert.equal((await inspect(sessionCookie)).status, 410);
  assert.equal(emails.filter((mail) => mail.to === target).length, 1);
  assert.equal(sqlite.prepare('SELECT email FROM account_emails').get()?.email, email);
});

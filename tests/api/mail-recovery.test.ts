import { sweepExpired } from '../../src/server/models/expiry.js';
import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import { timestamp } from '../../src/server/core/clock.js';
import { claimMailJob, settleMailJob } from '../../src/server/models/mail.js';
import {
  consumeMail,
  dispatchNotice,
  recoverMail,
} from '../../src/server/use-cases/auth/mail-queue.js';
import { fixture } from '../support.js';

afterEach(() => {
  vi.restoreAllMocks();
});

function notice(kind: 'removed' | 'changed') {
  const { env, sqlite, emails } = fixture();
  const now = timestamp();
  const time = vi.spyOn(Date, 'now').mockReturnValue(now * 1000);
  const at = (seconds: number) => time.mockReturnValue((now + seconds) * 1000);
  const payload = { id: crypto.randomUUID(), generation: 'production' };
  const jobs: { id: string; generation: string }[] = [];
  env.MAIL_QUEUE = {
    async send(envelope) {
      jobs.push(envelope);
      return { metadata: { metrics: { backlogCount: jobs.length, backlogBytes: 0 } } };
    },
  };
  sqlite.exec("INSERT INTO users(id) VALUES('owner')");
  sqlite
    .prepare(
      `
    INSERT INTO mail_jobs(user_id,id,kind,email,language,generation,created_at,expires_at)
    VALUES ('owner',?,?,'former@example.test','en',?,?,?)`,
    )
    .run(payload.id, kind, payload.generation, now * 1000, (now + 48 * 3600) * 1000);
  return { env, sqlite, emails, at, payload, jobs };
}

test.for(['removed', 'changed'] as const)(
  'a %s notice survives a provider outage and late queue acknowledgement',
  async (kind, { onTestFinished }) => {
    const { env, sqlite, emails, at, payload, jobs } = notice(kind);
    onTestFinished(() => sqlite.close());
    const provider = env.resendFetch;
    assert.ok(provider);
    let attempts = 0;
    env.resendFetch = async () => {
      attempts++;
      throw Error('mock outage');
    };
    const queue = env.MAIL_QUEUE;
    assert.ok(queue);
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // The consumer may already have scheduled its retry by the time the producer marks dispatch.
    env.MAIL_QUEUE = {
      async send(body) {
        await consumeMail(env, body);
        return queue.send(body);
      },
    };
    await dispatchNotice(env, payload.id);
    env.MAIL_QUEUE = queue;
    at(299);
    await consumeMail(env, payload);
    await recoverMail(env);
    assert.equal(attempts, 1);
    assert.equal(jobs.length, 1);
    for (const due of [300, 900]) {
      at(due);
      await recoverMail(env);
      await consumeMail(env, jobs.at(-1));
    }
    assert.equal(attempts, 3);
    assert.equal(jobs.length, 3);
    assert.equal(warning.mock.calls.flat().join(' ').includes('former@example.test'), false);
    env.resendFetch = provider;
    at(2099);
    await recoverMail(env);
    assert.equal(jobs.length, 3);
    at(2100);
    await recoverMail(env);
    assert.equal(jobs.length, 4);
    await Promise.all([consumeMail(env, jobs.at(-1)), consumeMail(env, payload)]);
    assert.equal(emails.length, 1);
    assert.equal(emails[0]?.to, 'former@example.test');
    assert.equal(sqlite.prepare('SELECT id FROM mail_jobs').get(), undefined);
  },
);

test('a crashed notice consumer is retried after its lease and cannot retire newer work', async ({
  onTestFinished,
}) => {
  const { env, sqlite, emails, at, payload, jobs } = notice('changed');
  onTestFinished(() => sqlite.close());
  await dispatchNotice(env, payload.id);
  const claim = () => claimMailJob(env, payload.id, payload.generation);
  const stale = await claim();
  assert.ok(stale);
  at(29);
  await recoverMail(env);
  assert.equal(jobs.length, 1);
  at(30);
  await recoverMail(env);
  assert.equal(jobs.length, 2);
  const retry = await claim();
  assert.ok(retry);
  await settleMailJob(env, stale, false);
  at(60);
  await recoverMail(env);
  assert.equal(jobs.length, 3);
  await consumeMail(env, jobs.at(-1));
  assert.equal(emails.length, 1);
});

test('an abandoned notice stops waking at its attempt limit and expires after 48 hours', async ({
  onTestFinished,
}) => {
  const { env, sqlite, emails, at, payload, jobs } = notice('removed');
  onTestFinished(() => sqlite.close());
  sqlite.exec('UPDATE mail_jobs SET attempts=16');
  const finalClaim = await claimMailJob(env, payload.id, payload.generation);
  assert.ok(finalClaim);
  at(300);
  await recoverMail(env);
  assert.equal(jobs.length, 0);
  await consumeMail(env, payload);
  assert.equal(emails.length, 0);
  at(48 * 3600);
  await sweepExpired(env);
  await recoverMail(env);
  assert.equal(sqlite.prepare('SELECT email FROM mail_jobs').get(), undefined);
});

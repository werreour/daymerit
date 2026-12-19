import { DEFAULT_PUBLIC_URL } from '../../src/shared/config.js';
import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { admitBotUpdateRateLimit } from '../../src/server/use-cases/messaging/intake.js';
import { telegramWebhook } from '../../src/server/http/webhooks/telegram.js';
import { claimDeliveryLease, receiveDelivery } from '../../src/server/models/deliveries.js';
import type { ModelItem } from '../../src/server/use-cases/bot/ai-types.js';
import { botText } from '../../src/server/use-cases/bot/language.js';
import {
  changeLinks,
  processScoringMessage,
} from '../../src/server/use-cases/bot/scoring-agent.js';
import type { BotService } from '../../src/server/use-cases/bot/service.js';
import { database } from '../database.js';
import worker, {
  createMemoryRateLimits,
  issueBrowserSession,
  returningTelegramUser,
} from '../support.js';
describe('Telegram webhook security, delivery leases, quotas, and bot resilience', () => {
  let dbCalls = 0;
  let telegramCalls = 0;
  function newFixture() {
    const { DB, sqlite } = database(() => {
      dbCalls++;
    });
    const env = {
      DB,
      ...createMemoryRateLimits().bindings,
      TELEGRAM_WEBHOOK_SECRET: 'secret'.repeat(10),
      TELEGRAM_BOT_TOKEN: 'test-token',
      XAI_API_KEY: 'test-key',
      ASSETS: { fetch: () => new Response('asset') },
    };
    return { env, sqlite };
  }
  let env: ReturnType<typeof newFixture>['env'];
  let sqlite: ReturnType<typeof newFixture>['sqlite'];
  const update = {
    update_id: 100,
    message: {
      message_id: 1,
      date: 1_700_000_000,
      from: { id: 123, is_bot: false, first_name: 'Test', language_code: 'en' },
      chat: { id: 123, type: 'private', first_name: 'Test' },
      text: '/start',
    },
  };
  const request = (data: unknown = update, secret = env.TELEGRAM_WEBHOOK_SECRET) =>
    new Request('https://calendar.example.test/webhook', {
      method: 'POST',
      headers: { 'X-Telegram-Bot-Api-Secret-Token': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  let fail = false;
  const fetcher: typeof fetch = async (url) => {
    assert.ok(
      (typeof url === 'string' ? url : url instanceof URL ? url.href : url.url).startsWith(
        'https://api.telegram.org/',
      ),
    );
    telegramCalls++;
    if (fail) {
      throw new Error('Temporary outage');
    }
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
  const handle = (req: Request) => telegramWebhook(req, env, { fetcher });
  const makeScoringUpdate = (updateId: number, senderId: number, languageCode = 'en') => ({
    update_id: updateId,
    message: {
      message_id: 1,
      date: 1_700_000_000,
      from: { id: senderId, is_bot: false, first_name: 'FailAdmit', language_code: languageCode },
      chat: { id: senderId, type: 'private', first_name: 'FailAdmit' },
      text: 'Recorded a run',
    },
  });
  const okScoringFetcher: typeof fetch = async (url) => {
    const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (href.startsWith('https://api.x.ai/')) {
      return Response.json({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ inScope: false, threadId: null, language: 'English' }),
              },
            ],
          },
        ],
      });
    }
    return Response.json({ ok: true, result: { message_id: 1 } });
  };

  beforeEach(() => {
    ({ env, sqlite } = newFixture());
    dbCalls = 0;
    telegramCalls = 0;
    fail = false;
  });
  afterEach(() => {
    sqlite.close();
  });

  test('pasted login text gets a local reply instead of a scoring turn', async () => {
    const data = makeScoringUpdate(191, 123);
    data.message.text = `My code is DM_AUTH_${'x'.repeat(43)}`;
    let sent = '';
    const response = await telegramWebhook(request(data), env, {
      fetcher: async (_url, init) => {
        assert.equal(init?.redirect, 'manual');
        assert.equal(typeof init?.body, 'string');
        sent = typeof init?.body === 'string' ? init.body : '';
        return Response.json({ ok: true, result: { message_id: 1 } });
      },
    });
    assert.equal(response.status, 200);
    assert.ok(sent.includes(botText('en', 'authRequestInvalid')));
    assert.equal(sqlite.prepare('SELECT 1 FROM scoring_work').get(), undefined);
  });

  test('private Telegram account commands and confirmation buttons bypass scoring', async () => {
    const account = await returningTelegramUser(env, '123');
    const sent: string[] = [];
    const send = (data: unknown) =>
      telegramWebhook(request(data), env, {
        fetcher: async (url, init) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          assert.ok(href.startsWith('https://api.telegram.org/'));
          assert.ok(typeof init?.body === 'string');
          sent.push(init.body);
          return Response.json({ ok: true, result: { message_id: 1 } });
        },
      });
    const tap = (id: number, data: string) =>
      send({
        update_id: id,
        callback_query: {
          id: String(id),
          from: update.message.from,
          message: update.message,
          data,
        },
      });
    await send({ ...update, message: { ...update.message, text: '/unlink' } });
    const first = sent.join('').match(/dm:remove:[\w-]{43}/)?.[0];
    assert.ok(first, sent.join(''));
    await tap(101, first);
    const second = sent.join('').match(/dm:erase:[\w-]{43}/)?.[0];
    assert.ok(second);
    assert.ok(sqlite.prepare('SELECT id FROM users WHERE id=?').get(account.id));
    await tap(102, second);
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get(account.id), undefined);
    assert.equal(sqlite.prepare('SELECT * FROM scoring_work').get(), undefined);
  });
  test('validates webhook secret, ignores invalid senders/groups, deduplicates deliveries, and bounds retry attempts', async () => {
    assert.equal((await handle(request(update, ''))).status, 403);
    assert.equal((await handle(request(update, 'wrong'))).status, 403);
    assert.equal(dbCalls, 0);
    assert.equal(telegramCalls, 0);
    assert.equal(
      (await worker.fetch(request(update, ''), env)).status,
      403,
      'Public /webhook routed through authentication',
    );
    assert.equal((await handle(request(null))).status, 400);
    assert.equal(
      (await handle(request({ ...update, message: { ...update.message, from: { id: 0 } } })))
        .status,
      200,
    );
    assert.equal(dbCalls, 0);
    assert.equal(telegramCalls, 0, 'Invalid sender IDs stay silent');
    assert.equal(
      (
        await handle(
          request({ ...update, message: { ...update.message, chat: { id: -1, type: 'group' } } }),
        )
      ).status,
      200,
    );
    assert.equal(dbCalls, 0);
    assert.equal((await handle(request())).status, 200);
    assert.equal(telegramCalls, 1);
    assert.equal((await handle(request())).status, 200);
    assert.equal(telegramCalls, 1, 'Duplicate delivery does not send twice');
    sqlite
      .prepare(
        "INSERT INTO messenger_deliveries(id,provider,external_key,status,lease_until,updated_at) VALUES(?,'telegram',?,'processing',?,?)",
      )
      .run('101', '0:101', Date.now() + 180_000, 0);
    assert.equal(
      (await handle(request({ ...update, update_id: 101 }))).status,
      503,
      'Active delivery is not processed concurrently',
    );
    sqlite
      .prepare(
        'UPDATE messenger_deliveries SET lease_until=0 WHERE CAST(substr(external_key,3) AS INTEGER)=101',
      )
      .run();
    assert.equal(
      (await handle(request({ ...update, update_id: 101 }))).status,
      200,
      'Expired delivery resumes',
    );
    fail = true;
    for (const status of [503, 503, 200]) {
      assert.equal((await handle(request({ ...update, update_id: 102 }))).status, status);
    }
    assert.equal(
      sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=102',
        )
        .get()!.attempts,
      3,
    );
    const before = telegramCalls;
    assert.equal((await handle(request({ ...update, update_id: 102 }))).status, 200);
    assert.equal(telegramCalls, before, 'Permanent failure is not retried indefinitely');
    fail = false;
  });

  test('keeps change links separate from checkpointed prose', async () => {
    const call = (id: string, name: string, result: unknown): ModelItem[] => [
      { type: 'function_call', call_id: id, name },
      { type: 'function_call_output', call_id: id, output: JSON.stringify(result) },
    ];
    const state = [
      ...call('a', 'add_event', { event: { date: '2026-12-05' } }),
      ...call('b', 'edit_event', { event: { date: '2026-12-06' }, previousDate: '2026-12-05' }),
      ...call('c', 'delete_event', { deleted: { date: '2026-12-04' } }),
      ...call('d', 'update_rubric', { version: 2 }),
      ...call('e', 'add_event', { error: 'Failed' }),
      ...call('f', 'find_events', { events: [{ date: '2026-12-03' }] }),
    ];
    const links = changeLinks(state);
    assert.equal(links.length, 4);
    assert.ok(links.includes(`${DEFAULT_PUBLIC_URL}/rubric`));
    assert.ok(links.some((x) => x.includes('/day/2026-12-04/review')));
    assert.ok(
      changeLinks(state, 'http://127.0.0.1:8766').every((x) =>
        x.startsWith('http://127.0.0.1:8766/'),
      ),
    );
    // The transport receives the links separately from conversation history.
    let delivered = '';
    let savedReply = '';
    const checkpointBot: BotService = {
      openTurn: async () => ({
        turn: {
          id: 'saved',
          delivered: 0,
          memory_saved: 0,
          state: [
            ...call('a', 'add_event', { event: { date: '2026-12-05' } }),
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Recorded +2.' }],
            },
          ],
          routing: { inScope: true, threadId: null, language: 'English' },
        },
        threads: [],
        recent: [],
        rubric: { notes: '', rules: [], version: 1 },
      }),
      routeTurn: async () => ({
        thread: { id: 'saved', language: 'English', summary: '' },
        history: [],
      }),
      saveSummary: async () => {},
      saveState: async (payload) => {
        if (payload.reply) {
          savedReply = payload.reply;
        }
      },
      runTool: async () => ({}),
    };
    await processScoringMessage({
      turnId: `telegram-${200}`,
      chatId: 123,
      text: 'Record activity',
      send: async (text, links) => {
        assert.deepEqual(links, [`${DEFAULT_PUBLIC_URL}/day/2026-12-05/review`]);
        delivered = text;
      },
      ai: {
        route: async () => ({ inScope: true, threadId: null, language: 'English' }),
        respond: async () => {
          throw Error('Must not call model');
        },
        summarize: async () => '',
      },
      bot: checkpointBot,
    });
    assert.equal(delivered, 'Recorded +2.');
    assert.equal(delivered, savedReply);
  });

  test('serves events and rubric ETags with 304 Not Modified and invalidates on write', async () => {
    const sessionCookie = await issueBrowserSession(env, '123');
    const read = async (path: string, etag?: string | null) =>
      worker.fetch(
        new Request(`https://calendar.example.test${path}`, {
          headers: {
            Cookie: sessionCookie,
            ...(etag ? { 'If-None-Match': etag } : {}),
          },
        }),
        env,
      );
    const snapshot = await read('/api/events');
    assert.equal(snapshot.status, 200);
    const etag = snapshot.headers.get('ETag');
    assert.ok(etag);
    assert.equal((await read('/api/events', etag)).status, 304);
    sqlite
      .prepare(
        'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run('etag-test', '2026-12-05', '12:00', 'Test', 2, '', '', '123');
    const changed = await read('/api/events', etag);
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('ETag'), etag);
    assert.equal((await expectReply(changed, replies.events)).events.length, 1);
    const guide = await read('/api/rubric');
    assert.equal(guide.status, 200);
    assert.equal((await read('/api/rubric', guide.headers.get('ETag'))).status, 304);
  });

  test('protects stale leases, trust boundaries, GrammyError terminal vs retryable codes, and non-registering /start commands', async () => {
    // A stale attempt finishing after another attempt claims the lease must not
    // overwrite that newer attempt's state.
    const stale = await telegramWebhook(request({ ...update, update_id: 104 }), env, {
      fetcher: async () => {
        sqlite
          .prepare(
            "UPDATE messenger_deliveries SET attempts=2,lease_until=?,status='processing' WHERE CAST(substr(external_key,3) AS INTEGER)=104",
          )
          .run(Date.now() + 180_000);
        return Response.json({ ok: true, result: { message_id: 1 } });
      },
    });
    assert.equal(
      stale.status,
      503,
      'A stale attempt cannot acknowledge another unfinished attempt',
    );
    assert.equal(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=104',
        )
        .get()?.status,
      'processing',
    );

    // Owner/chat mismatch and bot-originated updates stay silent with zero DB calls.
    const dbBeforeBoundary = dbCalls;
    const tgBeforeBoundary = telegramCalls;
    assert.equal(
      (
        await handle(
          request({
            ...update,
            update_id: 105,
            message: { ...update.message, chat: { id: 999, type: 'private', first_name: 'Other' } },
          }),
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await handle(
          request({
            ...update,
            update_id: 106,
            message: { ...update.message, from: { ...update.message.from, is_bot: true } },
          }),
        )
      ).status,
      200,
    );
    assert.equal(dbCalls, dbBeforeBoundary, 'Invalid private trust boundaries make zero DB calls');
    assert.equal(telegramCalls, tgBeforeBoundary);

    // Telegram GrammyError 403/400 are terminal on attempt 1 (unwrapped from BotError),
    // while 429/500 remain transient 503 retries.
    for (const [updateId, errorCode, description] of [
      [107, 403, 'Forbidden: bot was blocked by the user'],
      [108, 400, 'Bad Request: chat not found'],
    ] as const) {
      const res = await telegramWebhook(request({ ...update, update_id: updateId }), env, {
        fetcher: async () => Response.json({ ok: false, error_code: errorCode, description }),
      });
      assert.equal(res.status, 200);
      const row = sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=?',
        )
        .get(updateId) as { status: string; attempts: number } | undefined;
      assert.equal(row?.status, 'failed');
      assert.equal(row?.attempts, 1);
    }
    for (const [updateId, errorCode, description] of [
      [109, 429, 'Too Many Requests: retry later'],
      [110, 500, 'Internal Server Error'],
    ] as const) {
      const res = await telegramWebhook(request({ ...update, update_id: updateId }), env, {
        fetcher: async () => Response.json({ ok: false, error_code: errorCode, description }),
      });
      assert.equal(res.status, 503);
      const row = sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=?',
        )
        .get(updateId) as { status: string; attempts: number } | undefined;
      assert.equal(row?.status, 'processing');
      assert.equal(row?.attempts, 1);
    }

    // Internal rate-limit HttpError(429) stays terminal on attempt 1 (no 503 retry loop).
    const rateResetAt = Date.now() + 60_000;
    sqlite
      .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,?,?)')
      .run(await hash('bot:123'), 12, rateResetAt);
    const rateLimitedRes = await telegramWebhook(
      request({
        ...update,
        update_id: 111,
        message: { ...update.message, text: 'Scored a walk' },
      }),
      env,
      { fetcher: async () => Response.json({ ok: true, result: { message_id: 1 } }) },
    );
    assert.equal(rateLimitedRes.status, 200);
    const rateLimitedRow = sqlite
      .prepare(
        'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=111',
      )
      .get() as { status: string; attempts: number } | undefined;
    assert.equal(rateLimitedRow?.status, 'failed');
    assert.equal(rateLimitedRow?.attempts, 1);

    // Malformed /start auth_bad replies with help text without registering a new user.
    const malformedSent: string[] = [];
    const malformedRes = await telegramWebhook(
      request({
        update_id: 112,
        message: {
          message_id: 1,
          date: 1_700_000_000,
          from: { id: 888, is_bot: false, first_name: 'Unregistered', language_code: 'en' },
          chat: { id: 888, type: 'private', first_name: 'Unregistered' },
          text: '/start auth_bad',
        },
      }),
      env,
      {
        fetcher: async (_url, init) => {
          if (typeof init?.body === 'string') {
            malformedSent.push(init.body);
          }
          return Response.json({ ok: true, result: { message_id: 1 } });
        },
      },
    );
    assert.equal(malformedRes.status, 200);
    assert.equal(malformedSent.length, 1);
    assert.equal(
      sqlite.prepare("SELECT id FROM users WHERE id='888'").get(),
      undefined,
      'Malformed /start auth_ command never registers an account',
    );

    for (const [index, command] of ['/start', '/start@TestBot'].entries()) {
      const response = await telegramWebhook(
        request({
          update_id: 9000 + index,
          message: {
            message_id: 1,
            date: 1_700_000_000,
            from: { id: 889, is_bot: false, first_name: 'Unregistered', language_code: 'en' },
            chat: { id: 889, type: 'private', first_name: 'Unregistered' },
            text: command,
          },
        }),
        env,
        { fetcher: async () => Response.json({ ok: true, result: { message_id: 1 } }) },
      );
      assert.equal(response.status, 200);
      assert.equal(
        sqlite.prepare("SELECT id FROM users WHERE id='889'").get(),
        undefined,
        'Opening the bot must not register an account before approval or an activity request',
      );
    }
  });

  test('enforces durable once-only quota admission across retries and failed D1 admission batches', async () => {
    // 1. Durable admission: retry after transient failure does NOT double-charge or falsely 429 on #12.
    await returningTelegramUser(env, '701', 'en');
    const retrySenderId = 701;
    const retryBotHash = await hash(`bot:${retrySenderId}`);
    const activeWindowReset = Date.now() + 60_000;
    sqlite
      .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,?,?)')
      .run(retryBotHash, 11, activeWindowReset);
    let failedFirstSend = false;
    const retryScoringUpdate = {
      update_id: 201,
      message: {
        message_id: 1,
        date: 1_700_000_000,
        from: { id: retrySenderId, is_bot: false, first_name: 'Retry', language_code: 'en' },
        chat: { id: retrySenderId, type: 'private', first_name: 'Retry' },
        text: 'Walked in the park',
      },
    };
    const retryFetcher: typeof fetch = async (url) => {
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (href.endsWith('/sendMessage') && !failedFirstSend) {
        failedFirstSend = true;
        throw new Error('Transient Telegram outage after admission');
      }
      if (href.startsWith('https://api.x.ai/')) {
        return Response.json({
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({ inScope: false, threadId: null, language: 'English' }),
                },
              ],
            },
          ],
        });
      }
      return Response.json({ ok: true, result: { message_id: 1 } });
    };
    const retryFirst = await telegramWebhook(request(retryScoringUpdate), env, {
      fetcher: retryFetcher,
    });
    assert.equal(retryFirst.status, 503);
    assert.equal(
      (
        sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(retryBotHash) as {
          count: number;
        }
      ).count,
      12,
      'Attempt 1 admitted and charged slot 12/12',
    );
    assert.equal(
      (
        sqlite
          .prepare(
            'SELECT rate_admitted FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=201',
          )
          .get() as {
          rate_admitted: number;
        }
      ).rate_admitted,
      1,
    );
    const retrySecond = await telegramWebhook(request(retryScoringUpdate), env, {
      fetcher: retryFetcher,
    });
    assert.equal(retrySecond.status, 200, 'Retry of already-admitted message #12 succeeds');
    assert.equal(
      (
        sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(retryBotHash) as {
          count: number;
        }
      ).count,
      12,
      'Retry of already-admitted update never double-charges quota',
    );
    assert.equal(
      (
        sqlite
          .prepare(
            'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=201',
          )
          .get() as {
          status: string;
          attempts: number;
        }
      ).status,
      'done',
    );

    // 2. Retry after first-admission D1 storage failure STILL enforces quota (never bypasses!).
    const failAdmitSender = 702;
    const failAdmitHash = await hash(`bot:${failAdmitSender}`);
    const failingBatchEnv = {
      ...env,
      DB: {
        prepare: env.DB.prepare.bind(env.DB),
        exec: env.DB.exec.bind(env.DB),
        withSession: env.DB.withSession.bind(env.DB),
        dump: env.DB.dump.bind(env.DB),
        async batch() {
          throw new Error('Simulated D1 admission outage');
        },
      },
    };
    const failedAdmitAttempt1 = await telegramWebhook(
      request(makeScoringUpdate(202, failAdmitSender)),
      failingBatchEnv,
      { fetcher: async () => Response.json({ ok: true, result: { message_id: 1 } }) },
    );
    assert.equal(failedAdmitAttempt1.status, 503);
    assert.equal(
      sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(failAdmitHash),
      undefined,
      'Failed admission batch writes zero quota',
    );
    assert.equal(
      (
        sqlite
          .prepare(
            'SELECT rate_admitted FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=202',
          )
          .get() as {
          rate_admitted: number;
        }
      ).rate_admitted,
      0,
    );
    // Attempt 2 with healthy DB charges once and marks rate_admitted = 2.
    const recoveredAttempt2 = await telegramWebhook(
      request(makeScoringUpdate(202, failAdmitSender)),
      env,
      { fetcher: okScoringFetcher },
    );
    assert.equal(recoveredAttempt2.status, 200);
    assert.equal(
      (
        sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(failAdmitHash) as {
          count: number;
        }
      ).count,
      1,
      'Retry after uncharged admission failure charges quota once',
    );

    // Sub-case: if quota becomes exhausted after attempt 1 failed before admission, attempt 2 is denied.
    const bypassAttempt1 = await telegramWebhook(
      request(makeScoringUpdate(203, failAdmitSender)),
      failingBatchEnv,
      { fetcher: okScoringFetcher },
    );
    assert.equal(bypassAttempt1.status, 503);
    sqlite
      .prepare('UPDATE request_limits SET count=12, reset_at=? WHERE key=?')
      .run(Date.now() + 60_000, failAdmitHash);
    const bypassAttempt2 = await telegramWebhook(
      request(makeScoringUpdate(203, failAdmitSender)),
      env,
      { fetcher: okScoringFetcher },
    );
    assert.equal(bypassAttempt2.status, 200);
    const bypassRow = sqlite
      .prepare(
        'SELECT status,attempts,rate_admitted FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=203',
      )
      .get() as { status: string; attempts: number; rate_admitted: number };
    assert.equal(bypassRow.status, 'failed');
    assert.equal(bypassRow.attempts, 2);
    assert.equal(bypassRow.rate_admitted, 0);
    assert.equal(
      (
        sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(failAdmitHash) as {
          count: number;
        }
      ).count,
      12,
      'Denied uncharged retry writes zero quota rows',
    );
  });

  test('guards stale lease quota, throttles localized rate-limit notices, separates botControl quota, and isolates notice failures', async () => {
    // 3. Stale lease cannot burn quota or admit work.
    const staleSender = '703';
    const id = await receiveDelivery(env, 'telegram', '0:204');
    const staleClaim = await claimDeliveryLease(env.DB, id);
    assert.ok('lease' in staleClaim);
    sqlite
      .prepare(
        'UPDATE messenger_deliveries SET attempts=2, lease_until=? WHERE CAST(substr(external_key,3) AS INTEGER)=204',
      )
      .run(Date.now() + 180_000);
    const staleAdmission = await admitBotUpdateRateLimit(
      env,
      id,
      staleClaim.lease.attempt,
      'scoring',
      staleSender,
    );
    assert.deepEqual(staleAdmission, { status: 'lease_lost' });
    assert.equal(
      sqlite
        .prepare('SELECT count FROM request_limits WHERE key=?')
        .get(await hash(`bot:${staleSender}`)),
      undefined,
      'Stale lease never burns quota',
    );

    // 4. Rate-limited scoring flood sends at most ONE localized notice per window (never outbound flood).
    const floodSender = 704;
    const floodBotHash = await hash(`bot:${floodSender}`);
    sqlite
      .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,?,?)')
      .run(floodBotHash, 12, Date.now() + 60_000);
    const floodMessages: string[] = [];
    for (let index = 0; index < 5; index++) {
      const res = await telegramWebhook(
        request(makeScoringUpdate(210 + index, floodSender, 'ru')),
        env,
        {
          fetcher: async (_url, init) => {
            if (typeof init?.body === 'string') {
              floodMessages.push(init.body);
            }
            return Response.json({ ok: true, result: { message_id: 1 } });
          },
        },
      );
      assert.equal(res.status, 200);
      const row = sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=?',
        )
        .get(210 + index) as { status: string; attempts: number };
      assert.equal(row.status, 'failed');
      assert.equal(row.attempts, 1);
    }
    assert.equal(
      floodMessages.length,
      1,
      'At most one localized rate-limit notice is sent per window',
    );
    assert.ok(floodMessages[0]?.includes(botText('ru', 'rateLimited')));
    assert.equal(
      (
        sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(floodBotHash) as {
          count: number;
        }
      ).count,
      12,
    );

    // 5. /start and callback_query use independent botControl (30/60s) quota with bounded notice.
    const controlSender = 705;
    const controlBotHash = await hash(`bot:${controlSender}`);
    sqlite
      .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,?,?)')
      .run(controlBotHash, 12, Date.now() + 60_000);
    const controlMessages: string[] = [];
    for (let index = 0; index < 30; index++) {
      const controlUpdate =
        index % 2 === 0
          ? {
              update_id: 300 + index,
              message: {
                message_id: 1,
                date: 1_700_000_000,
                from: { id: controlSender, is_bot: false, first_name: 'Ctrl', language_code: 'en' },
                chat: { id: controlSender, type: 'private', first_name: 'Ctrl' },
                text: '/start',
              },
            }
          : {
              update_id: 300 + index,
              callback_query: {
                id: `cb-${index}`,
                chat_instance: 'ci-ctrl',
                from: { id: controlSender, is_bot: false, first_name: 'Ctrl', language_code: 'en' },
                message: {
                  message_id: 1,
                  date: 1_700_000_000,
                  chat: { id: controlSender, type: 'private', first_name: 'Ctrl' },
                },
                data: 'unknown',
              },
            };
      const res = await telegramWebhook(request(controlUpdate), env, {
        fetcher: async () => Response.json({ ok: true, result: { message_id: 1 } }),
      });
      assert.equal(res.status, 200);
      const row = sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=?',
        )
        .get(300 + index) as { status: string };
      assert.equal(
        row.status,
        'done',
        'botControl allows 30/60s even while botScoring is exhausted',
      );
    }
    for (let extra = 0; extra < 3; extra++) {
      const blockedControl = await telegramWebhook(
        request({
          update_id: 340 + extra,
          message: {
            message_id: 1,
            date: 1_700_000_000,
            from: { id: controlSender, is_bot: false, first_name: 'Ctrl', language_code: 'en' },
            chat: { id: controlSender, type: 'private', first_name: 'Ctrl' },
            text: '/start',
          },
        }),
        env,
        {
          fetcher: async (_url, init) => {
            if (typeof init?.body === 'string') {
              controlMessages.push(init.body);
            }
            return Response.json({ ok: true, result: { message_id: 1 } });
          },
        },
      );
      assert.equal(blockedControl.status, 200);
      assert.equal(
        (
          sqlite
            .prepare(
              'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=?',
            )
            .get(340 + extra) as { status: string }
        ).status,
        'failed',
      );
    }
    assert.equal(
      controlMessages.length,
      1,
      'botControl sends at most one localized notice per window',
    );
    assert.ok(controlMessages[0]?.includes(botText('en', 'rateLimited')));
    // A committed throttle rejection stays terminal even if its optional notice lookup fails.
    const noticeFailureSender = 850;
    sqlite
      .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,?,?)')
      .run(await hash(`bot:${noticeFailureSender}`), 12, Date.now() + 60_000);
    const noticeFailureEnv = {
      ...env,
      DB: {
        batch: env.DB.batch.bind(env.DB),
        exec: env.DB.exec.bind(env.DB),
        withSession: env.DB.withSession.bind(env.DB),
        dump: env.DB.dump.bind(env.DB),
        prepare(query: string) {
          if (query.includes('WITH req(')) {
            throw new Error('Simulated notice counter outage');
          }
          return env.DB.prepare(query);
        },
      },
    };
    const noticeFailure = await telegramWebhook(
      request(makeScoringUpdate(900, noticeFailureSender)),
      noticeFailureEnv,
      {
        fetcher: async () => {
          throw new Error('No external call expected');
        },
      },
    );
    assert.equal(noticeFailure.status, 200);
    assert.equal(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=900',
        )
        .get()?.status,
      'failed',
    );

    // Even an empty text message follows the scoring quota, matching grammY dispatch.
    const emptyText = makeScoringUpdate(901, noticeFailureSender);
    emptyText.message.text = '';
    assert.equal(
      (
        await telegramWebhook(request(emptyText), env, {
          fetcher: async (url) => {
            const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
            assert.ok(!href.startsWith('https://api.x.ai/'));
            return Response.json({ ok: true, result: { message_id: 1 } });
          },
        })
      ).status,
      200,
    );
    assert.equal(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=901',
        )
        .get()?.status,
      'failed',
    );
  });

  test('retries expired unclaimed leases and isolates transient DB or lease-loss errors during auth callbacks', async () => {
    // An expired, unclaimed lease must retry rather than acknowledge unfinished work.
    await returningTelegramUser(env, '851', 'en');
    const lostDuringReply = await telegramWebhook(request(makeScoringUpdate(902, 851)), env, {
      fetcher: async (url, init) => {
        const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
        if (href.endsWith('/sendMessage')) {
          sqlite
            .prepare(
              'UPDATE messenger_deliveries SET lease_until=0 WHERE CAST(substr(external_key,3) AS INTEGER)=902',
            )
            .run();
          throw new Error('Reply failed after lease expiry');
        }
        return okScoringFetcher(url, init);
      },
    });
    assert.equal(lostDuringReply.status, 503);
    assert.equal(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=902',
        )
        .get()?.status,
      'processing',
    );
    const recoveredExpiredReply = await telegramWebhook(request(makeScoringUpdate(902, 851)), env, {
      fetcher: okScoringFetcher,
    });
    assert.equal(recoveredExpiredReply.status, 200);
    assert.equal(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=902',
        )
        .get()?.status,
      'done',
    );
    assert.equal(
      sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(await hash('bot:851'))
        ?.count,
      1,
    );

    // Auth inspect/decide lease-loss and transient DB errors rethrow with zero outbound sends and preserve retryability.
    const authRaceChallenge = 'f'.repeat(43);
    const authRaceNow = Date.now();
    sqlite
      .prepare(
        "INSERT INTO auth_requests(provider,cookie_hash,request_hash,status,pending_until,expires_at,created_at,metadata,sender_id) VALUES('telegram',?,?,?,?,?,?,?,?)",
      )
      .run(
        'auth-race-cookie',
        await hash(authRaceChallenge),
        'pending',
        authRaceNow + 600_000,
        authRaceNow + 3600_000,
        authRaceNow,
        '{}',
        '852',
      );
    const authInspectOutageEnv = {
      ...env,
      DB: {
        batch: env.DB.batch.bind(env.DB),
        exec: env.DB.exec.bind(env.DB),
        withSession: env.DB.withSession.bind(env.DB),
        dump: env.DB.dump.bind(env.DB),
        prepare(query: string) {
          if (query.includes('auth_requests')) {
            throw new Error('Simulated transient D1 outage during auth');
          }
          return env.DB.prepare(query);
        },
      },
    };
    const authOutageSends: string[] = [];
    const authCallbackOutage = await telegramWebhook(
      request({
        update_id: 903,
        callback_query: {
          id: 'cb-outage',
          chat_instance: 'ci-852',
          from: { id: 852, is_bot: false, first_name: 'AuthRace', language_code: 'en' },
          message: {
            message_id: 1,
            date: 1_700_000_000,
            chat: { id: 852, type: 'private', first_name: 'AuthRace' },
          },
          data: `auth:approve:${authRaceChallenge}`,
        },
      }),
      authInspectOutageEnv,
      {
        fetcher: async (url) => {
          authOutageSends.push(
            typeof url === 'string' ? url : url instanceof URL ? url.href : url.url,
          );
          return Response.json({ ok: true, result: true });
        },
      },
    );
    assert.equal(authCallbackOutage.status, 503);
    assert.equal(authOutageSends.length, 0, 'Transient DB error in auth callback sends nothing');
    assert.equal(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=903',
        )
        .get()?.status,
      'processing',
    );

    // Lease loss inside auth.decide aborts cleanly with zero outbound Telegram calls.
    let expiredBeforeAuthRenew = false;
    const authLeaseLostEnv = {
      ...env,
      DB: {
        batch: env.DB.batch.bind(env.DB),
        exec: env.DB.exec.bind(env.DB),
        withSession: env.DB.withSession.bind(env.DB),
        dump: env.DB.dump.bind(env.DB),
        prepare(query: string) {
          if (!expiredBeforeAuthRenew && query.toLowerCase().includes('set "lease_until"')) {
            expiredBeforeAuthRenew = true;
            sqlite
              .prepare(
                'UPDATE messenger_deliveries SET lease_until=0 WHERE CAST(substr(external_key,3) AS INTEGER)=904',
              )
              .run();
          }
          return env.DB.prepare(query);
        },
      },
    };
    const authLeaseLostSends: string[] = [];
    const authLeaseLost = await telegramWebhook(
      request({
        update_id: 904,
        callback_query: {
          id: 'cb-lease-lost',
          chat_instance: 'ci-852',
          from: { id: 852, is_bot: false, first_name: 'AuthRace', language_code: 'en' },
          message: {
            message_id: 2,
            date: 1_700_000_000,
            chat: { id: 852, type: 'private', first_name: 'AuthRace' },
          },
          data: `auth:approve:${authRaceChallenge}`,
        },
      }),
      authLeaseLostEnv,
      {
        fetcher: async (url) => {
          authLeaseLostSends.push(
            typeof url === 'string' ? url : url instanceof URL ? url.href : url.url,
          );
          return Response.json({ ok: true, result: true });
        },
      },
    );
    assert.equal(expiredBeforeAuthRenew, true);
    assert.equal(authLeaseLost.status, 503);
    assert.equal(authLeaseLostSends.length, 0, 'Lost lease during auth callback sends nothing');
    assert.equal(
      sqlite.prepare('SELECT status FROM auth_requests WHERE cookie_hash=?').get('auth-race-cookie')
        ?.status,
      'pending',
    );
  });

  test('treats budget exhaustion and uncompactable state overflow as terminal with localized notice and /starting scoring quota', async () => {
    // Deterministic execution budget exhaustion is terminal on attempt 1 with localized notice (no paid repeats, no raw English leak).
    let loopingXaiCalls = 0;
    const terminalNoticeBodies: string[] = [];
    await returningTelegramUser(env, '853', 'ru');
    const terminalLoopRes = await telegramWebhook(
      request({
        update_id: 905,
        message: {
          message_id: 3,
          date: 1_700_000_000,
          from: { id: 853, is_bot: false, first_name: 'RuUser', language_code: 'ru' },
          chat: { id: 853, type: 'private', first_name: 'RuUser' },
          text: 'Проверь мой гид',
        },
      }),
      env,
      {
        fetcher: async (url, init) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          if (href.startsWith('https://api.x.ai/')) {
            loopingXaiCalls++;
            if (loopingXaiCalls === 1) {
              return Response.json({
                status: 'completed',
                output: [
                  {
                    type: 'message',
                    role: 'assistant',
                    content: [
                      {
                        type: 'output_text',
                        text: JSON.stringify({
                          inScope: true,
                          threadId: null,
                          language: 'Russian',
                        }),
                      },
                    ],
                  },
                ],
              });
            }
            return Response.json({
              status: 'completed',
              output: [
                {
                  type: 'function_call',
                  call_id: `wh-loop-${loopingXaiCalls}`,
                  name: 'read_rubric',
                  arguments: '{}',
                },
              ],
            });
          }
          if (href.endsWith('/sendMessage') && typeof init?.body === 'string') {
            terminalNoticeBodies.push(init.body);
          }
          return Response.json({ ok: true, result: { message_id: 30 } });
        },
      },
    );
    assert.equal(terminalLoopRes.status, 200);
    assert.equal(loopingXaiCalls, 9, '1 router call + 8 bounded model steps, no retries');
    assert.equal(
      sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=905',
        )
        .get()?.status,
      'failed',
    );
    assert.equal(
      sqlite
        .prepare(
          'SELECT attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=905',
        )
        .get()?.attempts,
      1,
    );
    assert.equal(terminalNoticeBodies.length, 1);
    assert.ok(terminalNoticeBodies[0]?.includes(botText('ru', 'requestFailed')));
    assert.ok(!terminalNoticeBodies[0]?.includes('The assistant did not finish'));

    // Redelivering the same update makes zero paid xAI calls.
    const redeliverLoop = await telegramWebhook(
      request({
        update_id: 905,
        message: {
          message_id: 3,
          date: 1_700_000_000,
          from: { id: 853, is_bot: false, first_name: 'RuUser', language_code: 'ru' },
          chat: { id: 853, type: 'private', first_name: 'RuUser' },
          text: 'Проверь мой гид',
        },
      }),
      env,
      {
        fetcher: async () => {
          throw new Error('No external calls expected after terminal budget failure');
        },
      },
    );
    assert.equal(redeliverLoop.status, 200);

    // Uncompactable state overflow is terminal on attempt 1 (no paid repeats, localized notice, committed edits kept).
    sqlite.prepare('INSERT INTO users(id,language,terms_accepted) VALUES(?,?,1)').run('855', 'ru');
    sqlite
      .prepare('INSERT INTO user_rubrics(user_id,document,version) VALUES(?,?,1)')
      .run('855', JSON.stringify({ notes: '', rules: [] }));
    sqlite
      .prepare('INSERT INTO linked_accounts(provider,provider_id,user_id) VALUES(?,?,?)')
      .run('telegram', '855', '855');
    await returningTelegramUser(env, '855', 'ru');
    for (const id of ['wh-huge-1', 'wh-huge-2']) {
      sqlite
        .prepare(
          'INSERT INTO events(id,date,time,title,points,context,description,version,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(id, '2026-12-08', '10:00', id, 5, 'x'.repeat(45_000), 'y'.repeat(45_000), 1, '855');
    }
    let hugeXaiCalls = 0;
    const hugeNotices: string[] = [];
    const hugeOverflowRes = await telegramWebhook(
      request({
        update_id: 907,
        message: {
          message_id: 4,
          date: 1_700_000_000,
          from: { id: 855, is_bot: false, first_name: 'HugeRu', language_code: 'ru' },
          chat: { id: 855, type: 'private', first_name: 'HugeRu' },
          text: 'Измени оба события',
        },
      }),
      env,
      {
        fetcher: async (url, init) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          if (href.startsWith('https://api.x.ai/')) {
            hugeXaiCalls++;
            if (hugeXaiCalls === 1) {
              return Response.json({
                status: 'completed',
                output: [
                  {
                    type: 'message',
                    role: 'assistant',
                    content: [
                      {
                        type: 'output_text',
                        text: JSON.stringify({
                          inScope: true,
                          threadId: null,
                          language: 'Russian',
                        }),
                      },
                    ],
                  },
                ],
              });
            }
            const targetId = hugeXaiCalls === 2 ? 'wh-huge-1' : 'wh-huge-2';
            return Response.json({
              status: 'completed',
              output: [
                {
                  type: 'function_call',
                  padding: 'x'.repeat(53000),
                  call_id: `wh-huge-call-${hugeXaiCalls}`,
                  name: 'edit_event',
                  arguments: JSON.stringify({
                    id: targetId,
                    version: 1,
                    changes: { points: 8 },
                  }),
                },
              ],
            });
          }
          if (href.endsWith('/sendMessage') && typeof init?.body === 'string') {
            hugeNotices.push(init.body);
          }
          return Response.json({ ok: true, result: { message_id: 31 } });
        },
      },
    );
    assert.equal(hugeOverflowRes.status, 200);
    assert.equal(hugeXaiCalls, 5, 'Router + two writes + overflow + final summary');
    assert.equal(
      sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=907',
        )
        .get()?.status,
      'done',
    );
    assert.equal(
      sqlite
        .prepare(
          'SELECT attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=907',
        )
        .get()?.attempts,
      1,
    );
    assert.equal(hugeNotices.length, 1);
    assert.match(hugeNotices[0] ?? '', /link_preview_options/);
    assert.match(hugeNotices[0] ?? '', /2026-12-08/);
    assert.ok(hugeNotices[0]?.includes(botText('ru', 'requestFailed')));
    assert.ok(!hugeNotices[0]?.includes('Turn context exceeded'));
    assert.equal(
      sqlite.prepare('SELECT points FROM events WHERE id=?').get('wh-huge-1')?.points,
      8,
    );
    assert.equal(
      sqlite.prepare('SELECT points FROM events WHERE id=?').get('wh-huge-2')?.points,
      8,
    );

    // Text starting with /start... (like /starting) uses scoring quota, matching runtime.ts.
    const startingText = makeScoringUpdate(906, 854);
    startingText.message.text = '/starting my walk';
    assert.equal(
      (
        await telegramWebhook(request(startingText), env, {
          fetcher: okScoringFetcher,
        })
      ).status,
      200,
    );
    assert.equal(
      sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(await hash('bot:854'))
        ?.count,
      1,
    );
  });

  test('tolerates expired callback query 400, skips false requestFailed after reply delivery, and skips 403 blocked bot notice', async () => {
    // B14 #8: Telegram 400 (query is too old) on answerCallbackQuery after auth.decide commits cleanly without requestFailed.
    const oldQueryNow = Date.now();
    const oldQueryChallenge = 'g'.repeat(43);
    sqlite
      .prepare(
        "INSERT INTO auth_requests(provider,cookie_hash,request_hash,status,pending_until,expires_at,created_at,metadata,sender_id) VALUES('telegram',?,?,?,?,?,?,?,?)",
      )
      .run(
        'old-query-cookie',
        await hash(oldQueryChallenge),
        'pending',
        oldQueryNow + 600_000,
        oldQueryNow + 3600_000,
        oldQueryNow,
        '{}',
        '856',
      );
    await returningTelegramUser(env, '856');
    const oldQueryMethods: string[] = [];
    const oldQueryRes = await telegramWebhook(
      request({
        update_id: 908,
        callback_query: {
          id: 'cb-old-query',
          chat_instance: 'ci-856',
          from: { id: 856, is_bot: false, first_name: 'OldQuery', language_code: 'en' },
          message: {
            message_id: 9,
            date: 1_700_000_000,
            chat: { id: 856, type: 'private', first_name: 'OldQuery' },
          },
          data: `auth:approve:${oldQueryChallenge}`,
        },
      }),
      env,
      {
        fetcher: async (url) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          const method = href.split('/').pop() ?? '';
          oldQueryMethods.push(method);
          if (method === 'answerCallbackQuery') {
            return Response.json({
              ok: false,
              error_code: 400,
              description: 'Bad Request: query is too old and response timeout expired',
            });
          }
          return Response.json({ ok: true, result: true });
        },
      },
    );
    assert.equal(oldQueryRes.status, 200);
    assert.deepEqual(oldQueryMethods, ['answerCallbackQuery', 'editMessageReplyMarkup']);
    assert.equal(
      sqlite.prepare('SELECT status FROM auth_requests WHERE cookie_hash=?').get('old-query-cookie')
        ?.status,
      'approved',
    );
    assert.equal(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=908',
        )
        .get()?.status,
      'done',
    );

    // B14 #8: saveMemory failing across all 3 attempts after deliverReply never sends a contradicting requestFailed message.
    const postDeliveryMessages: string[] = [];
    const failingSummaryFetcher: typeof fetch = async (url, init) => {
      const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      if (href.startsWith('https://api.x.ai/')) {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
          instructions?: string;
        };
        if (body.instructions?.includes('scope and conversation router')) {
          return Response.json({
            status: 'completed',
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [
                  {
                    type: 'output_text',
                    text: JSON.stringify({ inScope: true, threadId: null, language: 'English' }),
                  },
                ],
              },
            ],
          });
        }
        if (body.instructions?.includes('factual English summary')) {
          return new Response('Upstream summary failure', { status: 500 });
        }
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    reply: 'Your reply was delivered.',
                    claimedChanges: [],
                    destinations: [],
                  }),
                },
              ],
            },
          ],
        });
      }
      if (href.endsWith('/sendMessage') && typeof init?.body === 'string') {
        postDeliveryMessages.push(init.body);
      }
      return Response.json({ ok: true, result: { message_id: 40 } });
    };
    await returningTelegramUser(env, '857', 'en');
    const postDeliveryUpdate = makeScoringUpdate(909, 857);
    for (const expectedStatus of [503, 503, 200]) {
      assert.equal(
        (
          await telegramWebhook(request(postDeliveryUpdate), env, {
            fetcher: failingSummaryFetcher,
          })
        ).status,
        expectedStatus,
      );
    }
    assert.equal(
      postDeliveryMessages.length,
      1,
      'No false requestFailed after reply already delivered',
    );
    assert.ok(postDeliveryMessages[0]?.includes('Your reply was delivered.'));
    assert.equal(
      sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=909',
        )
        .get()?.status,
      'failed',
    );

    // B14 #8: Telegram 403 (blocked bot) skips doomed requestFailed sendMessage call.
    let blockedTelegramCalls = 0;
    const blockedRes = await telegramWebhook(request({ ...update, update_id: 910 }), env, {
      fetcher: async () => {
        blockedTelegramCalls++;
        return Response.json({
          ok: false,
          error_code: 403,
          description: 'Forbidden: bot was blocked by the user',
        });
      },
    });
    assert.equal(blockedRes.status, 200);
    assert.equal(
      blockedTelegramCalls,
      1,
      'Blocked bot must not attempt a second requestFailed send',
    );
  });
});

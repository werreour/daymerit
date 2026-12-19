import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { telegramWebhook } from '../../src/server/http/webhooks/telegram.js';
import { BotStore } from '../../src/server/models/bot.js';
import { claimDeliveryLease } from '../../src/server/models/deliveries.js';
import { ensureUser } from '../helpers/accounts.js';
import { acceptBotRegistration } from '../../src/server/models/users.js';
import { botText } from '../../src/server/use-cases/bot/language.js';
import { processScoringMessage } from '../../src/server/use-cases/bot/scoring-agent.js';
import { createDirectBotService } from '../../src/server/use-cases/bot/service.js';

import { sqlRow, returningTelegramUser } from '../support.js';
import { env, sqlite, seedScoringUser, makeWalkArgs, withBeforeBatch } from './scoring-fixture.js';
async function testBindTurnToThreadOwnership(): Promise<void> {
  await ensureUser(env, '301');
  await ensureUser(env, '302');
  const storeA = new BotStore(env, '301');
  const storeB = new BotStore(env, '302');
  const turnB = await storeB.createOrReadTurn('turn-b-only', '302', 'Private B');

  // Direct cross-user bind fails even if turn.user_id is forged in memory.
  await assert.rejects(storeA.bindTurnToThread(turnB, null, 'en'), { status: 404 });
  await assert.rejects(storeA.bindTurnToThread({ ...turnB, user_id: '301' }, null, 'en'), {
    status: 404,
  });
  assert.equal(
    sqlRow(sqlite.prepare('SELECT thread_id FROM bot_turns WHERE id=?').get('turn-b-only'))
      .thread_id,
    null,
  );
  assert.equal(
    sqlite.prepare('SELECT id FROM bot_threads WHERE id=?').get('turn-b-only'),
    undefined,
  );

  // TOCTOU race: another user creates target thread between SELECT pre-check and batch().
  const turnRaceOwner = await storeA.createOrReadTurn('turn-race-owner', '301', 'Owner race');
  const ownerRaceStore = new BotStore(
    {
      ...env,
      DB: withBeforeBatch(env.DB, () => {
        sqlite
          .prepare('INSERT INTO bot_threads(id,chat_id,language,user_id) VALUES(?,?,?,?)')
          .run('turn-race-owner', '302', 'ru', '302');
      }),
    },
    '301',
  );
  await assert.rejects(ownerRaceStore.bindTurnToThread(turnRaceOwner, null, 'en'), { status: 403 });
  assert.equal(
    sqlRow(sqlite.prepare('SELECT thread_id FROM bot_turns WHERE id=?').get('turn-race-owner'))
      .thread_id,
    null,
  );
  const foreignThread = sqlRow(
    sqlite
      .prepare('SELECT user_id,chat_id,language FROM bot_threads WHERE id=?')
      .get('turn-race-owner'),
  );
  assert.equal(foreignThread.user_id, '302');
  assert.equal(foreignThread.chat_id, '302');
  assert.equal(foreignThread.language, 'ru');

  // TOCTOU race: same user, different chat creates target thread between pre-check and batch().
  const turnRaceChat = await storeA.createOrReadTurn('turn-race-chat', '301', 'Chat race');
  const chatRaceStore = new BotStore(
    {
      ...env,
      DB: withBeforeBatch(env.DB, () => {
        sqlite
          .prepare('INSERT INTO bot_threads(id,chat_id,language,user_id) VALUES(?,?,?,?)')
          .run('turn-race-chat', '999', 'fr', '301');
      }),
    },
    '301',
  );
  await assert.rejects(chatRaceStore.bindTurnToThread(turnRaceChat, null, 'en'), { status: 403 });
  assert.equal(
    sqlRow(sqlite.prepare('SELECT thread_id FROM bot_turns WHERE id=?').get('turn-race-chat'))
      .thread_id,
    null,
  );
  const otherChatThread = sqlRow(
    sqlite.prepare('SELECT chat_id,language FROM bot_threads WHERE id=?').get('turn-race-chat'),
  );
  assert.equal(otherChatThread.chat_id, '999');
  assert.equal(otherChatThread.language, 'fr');
}

async function testDirectTerminalLeaseGuards(): Promise<void> {
  sqlite
    .prepare(
      "INSERT INTO messenger_deliveries(id,provider,external_key,status,attempts,lease_until,updated_at) VALUES(?,'telegram',?,'processing',2,0,0)",
    )
    .run('801', '0:801');
  const claimed = await claimDeliveryLease(env.DB, '801');
  assert.ok('lease' in claimed);
  assert.equal(claimed.lease.attempt, 3);
  sqlite
    .prepare(
      'UPDATE messenger_deliveries SET lease_until=0 WHERE CAST(substr(external_key,3) AS INTEGER)=801',
    )
    .run();
  const finalized = await claimDeliveryLease(env.DB, '801');
  assert.ok('outcome' in finalized);
  assert.equal(finalized.outcome, 'settled');
  assert.equal(
    sqlRow(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=801',
        )
        .get(),
    ).status,
    'failed',
  );
  await claimed.lease.complete();
  assert.equal(
    sqlRow(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=801',
        )
        .get(),
    ).status,
    'failed',
  );
  assert.equal(await claimed.lease.release(true), false);
}

async function testWebhookTerminalLeaseGuards(): Promise<void> {
  const webhookEnv = {
    ...env,
    TELEGRAM_WEBHOOK_SECRET: 'race-secret'.repeat(4),
    TELEGRAM_BOT_TOKEN: 'test-token',
    XAI_API_KEY: 'test-key',
  };
  const makeWebhookRequest = (updateId: number) =>
    new Request('https://ritm.test/webhook', {
      method: 'POST',
      headers: {
        'X-Telegram-Bot-Api-Secret-Token': webhookEnv.TELEGRAM_WEBHOOK_SECRET,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        update_id: updateId,
        message: {
          message_id: 1,
          date: 1_700_000_000,
          from: { id: 123, is_bot: false, first_name: 'Race', language_code: 'en' },
          chat: { id: 123, type: 'private', first_name: 'Race' },
          text: '/start',
        },
      }),
    });

  // Attempt 3 already finalized before failure must not send a spurious failure notice.
  sqlite
    .prepare(
      "INSERT INTO messenger_deliveries(id,provider,external_key,status,attempts,lease_until,updated_at) VALUES(?,'telegram',?,'processing',2,0,0)",
    )
    .run('802', '0:802');
  const sentOnFinalized: string[] = [];
  const resFinalized = await telegramWebhook(makeWebhookRequest(802), webhookEnv, {
    fetcher: async (_url, init) => {
      if (typeof init?.body === 'string') {
        sentOnFinalized.push(init.body);
      }
      sqlite
        .prepare(
          "UPDATE messenger_deliveries SET status='failed',lease_until=0 WHERE CAST(substr(external_key,3) AS INTEGER)=802",
        )
        .run();
      throw new Error('Stalled attempt-3 failure');
    },
  });
  assert.equal(resFinalized.status, 200);
  assert.equal(sentOnFinalized.length, 1, 'No spurious requestFailed reply after lease loss');
  assert.equal(
    sqlRow(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=802',
        )
        .get(),
    ).status,
    'failed',
  );

  // Attempt 3 still owning its lease on failure sends the terminal notice once.
  sqlite
    .prepare(
      "INSERT INTO messenger_deliveries(id,provider,external_key,status,attempts,lease_until,updated_at) VALUES(?,'telegram',?,'processing',2,0,0)",
    )
    .run('803', '0:803');
  const sentOnOwned: string[] = [];
  let attemptThreeCall = 0;
  const resOwned = await telegramWebhook(makeWebhookRequest(803), webhookEnv, {
    fetcher: async (_url, init) => {
      attemptThreeCall++;
      if (typeof init?.body === 'string') {
        sentOnOwned.push(init.body);
      }
      if (attemptThreeCall === 1) {
        throw new Error('Terminal outage');
      }
      return Response.json({ ok: true, result: { message_id: 2 } });
    },
  });
  assert.equal(resOwned.status, 200);
  assert.equal(sentOnOwned.length, 2);
  assert.ok(sentOnOwned[1]?.includes(botText('en', 'requestFailed')));
  assert.equal(
    sqlRow(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=803',
        )
        .get(),
    ).status,
    'failed',
  );

  // Attempt 3 already finalized before complete() must not overwrite failed with done.
  sqlite
    .prepare(
      "INSERT INTO messenger_deliveries(id,provider,external_key,status,attempts,lease_until,updated_at) VALUES(?,'telegram',?,'processing',2,0,0)",
    )
    .run('804', '0:804');
  const resStaleComplete = await telegramWebhook(makeWebhookRequest(804), webhookEnv, {
    fetcher: async () => {
      sqlite
        .prepare(
          "UPDATE messenger_deliveries SET status='failed',lease_until=0 WHERE CAST(substr(external_key,3) AS INTEGER)=804",
        )
        .run();
      return Response.json({ ok: true, result: { message_id: 3 } });
    },
  });
  assert.equal(resStaleComplete.status, 200);
  assert.equal(
    sqlRow(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=804',
        )
        .get(),
    ).status,
    'failed',
  );
}

async function testDirectWebhookAndBotService(): Promise<void> {
  const directEnv = {
    ...env,
    TELEGRAM_WEBHOOK_SECRET: 'direct-secret'.repeat(4),
    TELEGRAM_BOT_TOKEN: 'test-token',
    XAI_API_KEY: 'test-key',
  };
  const makeRequest = (body: unknown) =>
    new Request('https://ritm.test/webhook', {
      method: 'POST',
      headers: {
        'X-Telegram-Bot-Api-Secret-Token': directEnv.TELEGRAM_WEBHOOK_SECRET,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

  // Direct auth inspect + deny runs without HTTP dispatch and does not register user 905.
  const challenge = 'd'.repeat(43);
  const now = Date.now();
  sqlite
    .prepare(
      "INSERT INTO auth_requests(provider,cookie_hash,request_hash,status,pending_until,expires_at,created_at,metadata) VALUES('telegram',?,?,?,?,?,?,?)",
    )
    .run(
      'direct-cookie',
      await hash(challenge),
      'pending',
      now + 600_000,
      now + 3600_000,
      now,
      '{}',
    );
  const authBodies: string[] = [];
  const authFetcher: typeof fetch = async (_url, init) => {
    if (typeof init?.body === 'string') {
      authBodies.push(init.body);
    }
    return Response.json({ ok: true, result: { message_id: 10 } });
  };
  const inspectRes = await telegramWebhook(
    makeRequest({
      update_id: 9051,
      message: {
        message_id: 1,
        date: 1_700_000_000,
        from: { id: 905, is_bot: false, first_name: 'Direct', language_code: 'en' },
        chat: { id: 905, type: 'private', first_name: 'Direct' },
        text: `/start auth_${challenge}`,
      },
    }),
    directEnv,
    { fetcher: authFetcher },
  );
  assert.equal(inspectRes.status, 200);
  assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get('905'), undefined);
  assert.ok(authBodies.some((body) => body.includes(`auth:approve:${challenge}`)));

  const denyRes = await telegramWebhook(
    makeRequest({
      update_id: 9052,
      callback_query: {
        id: 'cb-905',
        chat_instance: 'ci-905',
        from: { id: 905, is_bot: false, first_name: 'Direct', language_code: 'en' },
        message: {
          message_id: 10,
          date: 1_700_000_000,
          chat: { id: 905, type: 'private', first_name: 'Direct' },
        },
        data: `auth:deny:${challenge}`,
      },
    }),
    directEnv,
    { fetcher: authFetcher },
  );
  assert.equal(denyRes.status, 200);
  assert.equal(sqlite.prepare('SELECT id FROM users WHERE id=?').get('905'), undefined);
  assert.equal(
    sqlRow(
      sqlite.prepare('SELECT status FROM auth_requests WHERE cookie_hash=?').get('direct-cookie'),
    ).status,
    'denied',
  );

  // Direct BotService runs scoring + tools without Backend/HTTP transport.
  const profile906 = await acceptBotRegistration(env, '906');
  await seedScoringUser(profile906.id);
  let directReply = '';
  let directStep = 0;
  const directResult = await processScoringMessage({
    turnId: `telegram-${9060}`,
    chatId: 906,
    text: 'Set UTC and log walk',
    bot: createDirectBotService(new BotStore(env, profile906.id), profile906),
    ai: {
      route: async () => ({ inScope: true, threadId: null, language: 'English' }),
      respond: async () => {
        directStep++;
        if (directStep === 1) {
          return {
            output: [
              {
                type: 'function_call',
                call_id: 'direct-tz',
                name: 'set_timezone',
                arguments: JSON.stringify({ timeZone: 'UTC' }),
              },
            ],
          };
        }
        if (directStep === 2) {
          return {
            output: [
              {
                type: 'function_call',
                call_id: 'direct-add',
                name: 'add_event',
                arguments: JSON.stringify(makeWalkArgs('Direct Service Walk')),
              },
            ],
          };
        }
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Direct service saved walk (+5).' }],
            },
          ],
        };
      },
      summarize: async () => 'Saved Direct Service Walk.',
    },
    send: async (reply) => {
      directReply = reply;
    },
  });
  assert.match(directReply, /Direct service saved walk \(\+5\)/);
  assert.doesNotMatch(directReply, /https?:/);
  assert.ok(directResult.links.some((url) => url.endsWith('/day/2026-12-08/review')));
  assert.equal(
    sqlRow(sqlite.prepare('SELECT time_zone FROM users WHERE id=?').get(profile906.id)).time_zone,
    'UTC',
  );

  // Full webhook scoring flow runs directly through account-bound services.
  let xaiCalls = 0;
  const telegramSent: string[] = [];
  await returningTelegramUser(directEnv, '907');
  await returningTelegramUser(directEnv, '905');
  const fullWebhookRes = await telegramWebhook(
    makeRequest({
      update_id: 9070,
      message: {
        message_id: 2,
        date: 1_700_000_000,
        from: { id: 907, is_bot: false, first_name: 'Scorer', language_code: 'en' },
        chat: { id: 907, type: 'private', first_name: 'Scorer' },
        text: 'What can I log?',
      },
    }),
    directEnv,
    {
      fetcher: async (url, init) => {
        const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
        if (href.startsWith('https://api.x.ai/')) {
          xaiCalls++;
          const text =
            xaiCalls === 1
              ? JSON.stringify({ inScope: true, threadId: null, language: 'English' })
              : xaiCalls === 2
                ? JSON.stringify({
                    reply: 'Tell me any activity to score.',
                    claimedChanges: [],
                    destinations: [],
                  })
                : 'Explained how to log activities.';
          return Response.json({
            status: 'completed',
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text }],
              },
            ],
          });
        }
        if (typeof init?.body === 'string') {
          telegramSent.push(init.body);
        }
        return Response.json({ ok: true, result: { message_id: 20 } });
      },
    },
  );
  assert.equal(fullWebhookRes.status, 200);
  assert.equal(xaiCalls, 3);
  assert.ok(telegramSent.some((body) => body.includes('Tell me any activity to score.')));
  const savedTurn = sqlRow(
    sqlite
      .prepare(
        'SELECT delivered,memory_saved FROM bot_turns WHERE delivery_id=(SELECT id FROM messenger_deliveries WHERE external_key=?)',
      )
      .get('0:9070'),
  );
  assert.equal(savedTurn.delivered, 1);
  assert.equal(savedTurn.memory_saved, 1);

  // Approval callback succeeds cleanly through telegramWebhook even if keyboard removal returns 400.
  const retryChallenge = 'e'.repeat(43);
  sqlite
    .prepare(
      "INSERT INTO auth_requests(provider,cookie_hash,request_hash,status,pending_until,expires_at,created_at,metadata,sender_id) VALUES('telegram',?,?,?,?,?,?,?,?)",
    )
    .run(
      'direct-approve-cookie',
      await hash(retryChallenge),
      'pending',
      now + 600_000,
      now + 3600_000,
      now,
      '{}',
      '905',
    );
  const approveMethods: string[] = [];
  const approveRes = await telegramWebhook(
    makeRequest({
      update_id: 9053,
      callback_query: {
        id: 'cb-905-approve',
        chat_instance: 'ci-905',
        from: { id: 905, is_bot: false, first_name: 'Direct', language_code: 'en' },
        message: {
          message_id: 11,
          date: 1_700_000_000,
          chat: { id: 905, type: 'private', first_name: 'Direct' },
        },
        data: `auth:approve:${retryChallenge}`,
      },
    }),
    directEnv,
    {
      fetcher: async (url) => {
        const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
        const method = href.split('/').pop() ?? '';
        approveMethods.push(method);
        if (method === 'editMessageReplyMarkup') {
          return Response.json({
            ok: false,
            error_code: 400,
            description: 'Bad Request: message is not modified',
          });
        }
        return Response.json({ ok: true, result: true });
      },
    },
  );
  assert.equal(approveRes.status, 200);
  assert.deepEqual(approveMethods, ['answerCallbackQuery', 'editMessageReplyMarkup']);
  assert.equal(
    sqlRow(
      sqlite
        .prepare('SELECT status FROM auth_requests WHERE cookie_hash=?')
        .get('direct-approve-cookie'),
    ).status,
    'approved',
  );
  assert.equal(
    sqlRow(
      sqlite
        .prepare(
          'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=?',
        )
        .get(9053),
    ).status,
    'done',
  );
}

describe('bot concurrency, receipt idempotency, lease guards, and budget limits', () => {
  test(
    'enforces thread ownership TOCTOU checks in bindTurnToThread',
    testBindTurnToThreadOwnership,
  );
  test('enforces direct terminal delivery lease guards', testDirectTerminalLeaseGuards);
  test('enforces webhook terminal delivery lease guards', testWebhookTerminalLeaseGuards);
  test(
    'runs direct webhook and BotService integration flows cleanly',
    testDirectWebhookAndBotService,
  );
});

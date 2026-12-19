import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import { telegramWebhook } from '../../src/server/http/webhooks/telegram.js';
import {
  PostDeliveryError,
  processScoringMessage,
} from '../../src/server/use-cases/bot/scoring-agent.js';
import type { BotService } from '../../src/server/use-cases/bot/service.js';
import { database } from '../database.js';
import { createMemoryRateLimits, returningTelegramUser } from '../support.js';
describe('PostDeliveryError when delivered-state write fails after send', () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  test('processScoringMessage wraps delivered saveState failure in PostDeliveryError after send succeeds', async () => {
    let sentReplies = 0;
    const bot: BotService = {
      openTurn: async () => ({
        turn: {
          id: 'telegram-7001',
          state: [],
          delivered: 0,
          memory_saved: 0,
        },
        threads: [],
        recent: [],
        rubric: { notes: '', rules: [], version: 1 },
      }),
      routeTurn: async () => ({
        thread: { id: 'telegram-7001', language: 'English', summary: null },
        history: [],
      }),
      saveSummary: async () => {},
      saveState: async (payload) => {
        if (payload.delivered) {
          throw new Error('D1 failed while persisting delivered=1');
        }
      },
      runTool: async () => ({}),
    };

    await assert.rejects(
      processScoringMessage({
        turnId: `telegram-${7001}`,
        chatId: 123,
        text: 'Hello',
        bot,
        ai: {
          route: async () => ({ inScope: true, threadId: null, language: 'English' }),
          respond: async () => ({
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Delivered once.' }],
              },
            ],
          }),
          summarize: async () => 'Summary',
        },
        send: async () => {
          sentReplies += 1;
        },
      }),
      (err) => err instanceof PostDeliveryError && /persisting delivered=1/.test(err.message),
    );
    assert.equal(sentReplies, 1);
  });

  test('telegramWebhook skips contradicting requestFailed on attempt 3 when delivered=1 state write fails after sendMessage', async () => {
    const { DB, sqlite } = database();
    cleanups.push(() => sqlite.close());

    sqlite
      .prepare(
        "INSERT INTO messenger_deliveries(id,provider,external_key,status,attempts,lease_until,updated_at) VALUES(?,'telegram',?,'processing',2,0,0)",
      )
      .run('7002', '0:7002');

    let replySent = false;
    let failedDeliveredSaves = 0;
    const flakyDb: D1Database = {
      ...DB,
      batch: DB.batch.bind(DB),
      exec: DB.exec.bind(DB),
      withSession: DB.withSession.bind(DB),
      dump: DB.dump.bind(DB),
      prepare(query: string) {
        if (
          replySent &&
          failedDeliveredSaves < 2 &&
          query.toLowerCase().includes('update "bot_turns"')
        ) {
          failedDeliveredSaves++;
          throw new Error('Simulated D1 outage on delivered=1 write');
        }
        return DB.prepare(query);
      },
    };

    const env = {
      DB: flakyDb,
      ...createMemoryRateLimits().bindings,
      TELEGRAM_WEBHOOK_SECRET: 'closing-secret'.repeat(3),
      TELEGRAM_BOT_TOKEN: 'test-token',
      XAI_API_KEY: 'test-key',
      ASSETS: { fetch: () => new Response('asset') },
    };

    const sentMessages: string[] = [];
    await returningTelegramUser(env, '702');
    const response = await telegramWebhook(
      new Request('https://daymerit.test/webhook', {
        method: 'POST',
        headers: {
          'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          update_id: 7002,
          message: {
            message_id: 1,
            date: 1_700_000_000,
            from: { id: 702, is_bot: false, first_name: 'Closing', language_code: 'en' },
            chat: { id: 702, type: 'private', first_name: 'Closing' },
            text: 'Log a walk',
          },
        }),
      }),
      env,
      {
        fetcher: async (url, init) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          if (href.startsWith('https://api.x.ai/')) {
            const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
              instructions?: string;
            };
            const text = body.instructions?.includes('scope and conversation router')
              ? JSON.stringify({ inScope: true, threadId: null, language: 'English' })
              : JSON.stringify({
                  reply: 'Already delivered answer.',
                  claimedChanges: [],
                  destinations: [],
                });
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
          if (href.endsWith('/sendMessage') && typeof init?.body === 'string') {
            sentMessages.push(init.body);
            if (init.body.includes('Already delivered answer.')) {
              replySent = true;
            }
          }
          return Response.json({ ok: true, result: { message_id: 77 } });
        },
      },
    );

    assert.equal(failedDeliveredSaves, 2);
    assert.equal(response.status, 200);
    assert.equal(sentMessages.length, 1, 'Must not send requestFailed after real reply was sent');
    assert.ok(sentMessages[0]?.includes('Already delivered answer.'));
    assert.equal(
      sqlite
        .prepare(
          'SELECT status,attempts FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=7002',
        )
        .get()?.status,
      'failed',
    );
  });
});

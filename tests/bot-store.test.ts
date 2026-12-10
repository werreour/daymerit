import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { botToolCallSchema } from '../src/server/use-cases/bot/tool-definitions.js';
import { parse } from '../src/shared/schemas.js';
import { createTestBotService, fixture, sqlRow, type TestReply } from './support.js';

describe('bot store', () => {
  const { env: config, sqlite } = fixture();

  afterAll(() => {
    sqlite.close();
  });

  test('handles backend negative scoring, idempotent tool receipts, multilingual event storage, stale rubric checks, and rubric restore', async () => {
    const { bot } = await createTestBotService(config, '123');
    const id = `store-test-${crypto.randomUUID()}`;
    const turn = await bot.openTurn({
      id,
      chatId: '-999987651',
      text: 'Store regression test',
    });
    const original = turn.rubric;
    const call = async (callId: string, name: string, args: unknown): Promise<TestReply> =>
      (await bot.runTool(
        parse(botToolCallSchema, { turnId: id, callId, name, args }),
      )) as TestReply;
    const guide = await call('rule', 'update_rubric', {
      version: original.version,
      document: {
        notes: original.notes,
        rules: [
          ...original.rules,
          {
            id: 'test-penalty',
            title: 'Test distraction',
            unit: 'occurrence',
            criteria: 'A test distraction.',
            points: -3,
          },
        ],
      },
    });
    try {
      const args = {
        title: 'Test activity',
        date: '2026-12-05',
        time: '10:00',
        context: 'English context',
        description: 'English description',
        ruleId: 'test-penalty',
        rubricVersion: guide.version,
        quantity: 2,
      };
      const added = await call('create', 'add_event', args);
      assert.equal(added.event.points, -6);
      assert.deepEqual(await call('create', 'add_event', args), added);
      const localized = await call('localized', 'add_event', {
        ...args,
        title: 'Русский заголовок',
        context: 'Контекст',
        description: 'Описание',
      });
      assert.equal(localized.event.title, 'Русский заголовок');
      assert.equal(localized.event.points, -6);
      await assert.rejects(call('empty-title', 'add_event', { ...args, title: '   ' }), {
        status: 400,
      });
      await assert.rejects(
        call('stale', 'add_event', { ...args, rubricVersion: original.version }),
        {
          status: 409,
        },
      );
      const edited = await call('edit', 'edit_event', {
        id: added.event.id,
        version: 1,
        changes: { points: 4 },
      });
      assert.equal(edited.event.version, 2);
      assert.deepEqual(
        await call('edit', 'edit_event', {
          id: added.event.id,
          version: 1,
          changes: { points: 4 },
        }),
        edited,
      );
      const deleted = await call('delete', 'delete_event', { id: added.event.id, version: 2 });
      assert.equal(deleted.deleted.id, added.event.id);
      assert.deepEqual(
        await call('delete', 'delete_event', { id: added.event.id, version: 2 }),
        deleted,
      );
    } finally {
      const current = await call('current', 'read_rubric', {});
      await call('restore', 'update_rubric', {
        version: current.version,
        document: { notes: original.notes, rules: original.rules },
      });
    }
  });

  test('ignores stale bindTurnToThread calls without mutating unrelated threads', async () => {
    const { bot, store } = await createTestBotService(config, '123');
    await bot.openTurn({
      id: 'routing-race',
      chatId: 'routing-chat',
      text: 'Pending routing',
    });
    const pendingTurn = await store.readTurn('routing-race');
    assert.ok(pendingTurn);
    for (const threadId of ['routing-winner', 'routing-loser']) {
      sqlite
        .prepare('INSERT INTO bot_threads(id,chat_id,language,user_id) VALUES(?,?,?,?)')
        .run(threadId, 'routing-chat', 'en', pendingTurn.user_id);
    }
    await store.bindTurnToThread(pendingTurn, 'routing-winner', 'de');
    await store.bindTurnToThread(pendingTurn, 'routing-loser', 'ja');
    assert.equal(
      sqlRow(sqlite.prepare('SELECT language FROM bot_threads WHERE id=?').get('routing-loser'))
        .language,
      'en',
      'A stale routing attempt must not alter an unrelated thread',
    );
  });
});

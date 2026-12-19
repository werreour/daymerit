import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { BotStore } from '../../src/server/models/bot.js';
import { acceptBotRegistration } from '../../src/server/models/users.js';
import { createTelegramRuntime } from '../../src/server/use-cases/bot/runtime.js';
import { tools as botTools } from '../../src/server/use-cases/bot/scoring-agent.js';
import { createDirectBotService } from '../../src/server/use-cases/bot/service.js';
import { botToolCallSchema } from '../../src/server/use-cases/bot/tool-definitions.js';
import { parse } from '../../src/shared/schemas.js';
import { createTestTelegramServices, fixture, issueTestMcpAccess } from '../support.js';

const privateTitle = 'Victim private activity sentinel';
const privateGuide = 'Victim private guide sentinel';

function noPrivate(value: unknown) {
  const serialized = JSON.stringify(value);
  assert.ok(!serialized.includes(privateTitle));
  assert.ok(!serialized.includes(privateGuide));
}

function noIdentitySelectors(schema: unknown) {
  if (!schema || typeof schema !== 'object') {
    return;
  }
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'properties' && value && typeof value === 'object') {
      for (const field of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId']) {
        assert.ok(!(field in value));
      }
    }
    noIdentitySelectors(value);
  }
}

describe('tenant boundaries across MCP, bot tools, and Telegram runtime', () => {
  const { env, fetch, sqlite } = fixture();
  const origin = 'https://ritm.test';
  let user123: Awaited<ReturnType<typeof acceptBotRegistration>>;
  let victimId: string;
  let credential = '';
  let credential456 = '';

  beforeAll(async () => {
    user123 = await acceptBotRegistration(env, '123');
    victimId = (await acceptBotRegistration(env, '456')).id;
    for (const [id, owner, title] of [
      ['own-event', user123.id, 'Own activity'],
      ['victim-event', victimId, privateTitle],
    ]) {
      sqlite
        .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
        .run(id!, '2026-12-08', '10:00', title!, 5, owner!);
    }
    sqlite
      .prepare('UPDATE user_rubrics SET document=? WHERE user_id=?')
      .run(JSON.stringify({ notes: privateGuide, rules: [] }), victimId);
    sqlite
      .prepare(
        `INSERT INTO bot_turns(channel,id,chat_id,user_id,user_text) VALUES('telegram',?,?,?,?)`,
      )
      .run('victim-turn', '456', victimId, privateTitle);
    sqlite
      .prepare('INSERT INTO bot_threads(id,chat_id,user_id,language,summary) VALUES(?,?,?,?,?)')
      .run('victim-thread', '456', victimId, 'en', privateGuide);
    credential = (await issueTestMcpAccess(env, user123.id)).token;
    credential456 = (await issueTestMcpAccess(env, victimId)).token;
  });

  afterAll(() => {
    sqlite.close();
  });

  const mcp = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await fetch(`${origin}/mcp?userId=${victimId}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credential}`,
        'Content-Type': 'application/json',
        'X-Ritm-User-Id': victimId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args, userId: victimId },
      }),
    });
    const result = await expectReply(response, replies.mcpResult);
    noPrivate(result);
    return result;
  };

  test('blocks spoofed MCP headers, query params, offsets, and foreign IDs from reading or mutating another tenant', async () => {
    const rejectedOffset = await mcp('list_events', { offset: 0 });
    assert.ok(rejectedOffset.error || rejectedOffset.result?.isError);
    const excessiveOffset = await mcp('list_events', { offset: 1000001 });
    assert.ok(excessiveOffset.error || excessiveOffset.result?.isError);
    const own = await mcp('list_events');
    assert.ok(JSON.stringify(own).includes('own-event'));
    assert.ok(!JSON.stringify(own).includes('victim-event'));
    for (const name of ['get_event', 'update_event', 'delete_event']) {
      const args =
        name === 'get_event'
          ? { id: 'victim-event' }
          : name === 'update_event'
            ? { id: 'victim-event', version: 1, changes: { title: 'Stolen' } }
            : { id: 'victim-event', version: 1 };
      assert.equal((await mcp(name, args)).result.isError, true);
    }
    await mcp('get_scoring_guide');
    for (const field of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId']) {
      const result = await mcp('list_events', { [field]: victimId });
      assert.ok(result.error || result.result?.isError);
    }
    await mcp('update_event', {
      id: 'own-event',
      version: 1,
      changes: { user_id: victimId, title: 'Stolen' },
    });
    assert.equal(
      sqlite.prepare("SELECT title FROM events WHERE id='own-event'").get()?.title,
      'Own activity',
    );
    assert.equal(
      sqlite.prepare("SELECT title FROM events WHERE id='victim-event'").get()?.title,
      privateTitle,
    );
  });

  test('isolates bot tools, turns, threads, and schemas from identity selectors and model-injected user IDs', async () => {
    const bot123 = createDirectBotService(new BotStore(env, user123.id), user123);
    const runBotTool = async (call: unknown) => {
      const result = await bot123.runTool(parse(botToolCallSchema, call));
      noPrivate(result);
      return result;
    };
    await bot123.openTurn({
      chatId: '123',
      id: 'own-turn',
      text: 'Own message',
    });
    for (const field of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId']) {
      await assert.rejects(
        runBotTool({
          turnId: 'own-turn',
          callId: field,
          name: 'read_rubric',
          args: { [field]: victimId },
        }),
        { status: 400 },
      );
    }
    await assert.rejects(
      runBotTool({
        turnId: 'own-turn',
        callId: 'irrelevant',
        name: 'read_rubric',
        args: { query: 'not an allowed argument' },
      }),
      { status: 400 },
    );
    await assert.rejects(
      runBotTool({
        turnId: 'own-turn',
        callId: 'prototype',
        name: 'constructor',
        args: {},
      }),
      { status: 400 },
    );
    await assert.rejects(
      runBotTool({
        turnId: 'victim-turn',
        callId: 'foreign-turn',
        name: 'read_rubric',
        args: {},
      }),
      { status: 409 },
    );
    await assert.rejects(
      bot123.routeTurn({
        id: 'own-turn',
        threadId: 'victim-thread',
        language: 'en',
      }),
      { status: 403 },
    );
    await assert.rejects(bot123.saveState({ id: 'victim-turn', state: [], reply: 'Stolen' }), {
      status: 404,
    });
    const eventAttempt = await runBotTool({
      turnId: 'own-turn',
      callId: 'find',
      name: 'find_events',
      args: {},
    });
    assert.ok(!JSON.stringify(eventAttempt).includes('victim-event'));
    for (const name of ['edit_event', 'delete_event']) {
      await assert.rejects(
        runBotTool({
          turnId: 'own-turn',
          callId: name,
          name,
          args: {
            id: 'victim-event',
            version: 1,
            ...(name === 'edit_event' ? { changes: { title: 'Stolen' } } : {}),
          },
        }),
        { status: 404 },
      );
    }

    const catalogResponse = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    const catalog = await expectReply(catalogResponse, replies.tools);
    for (const tool of catalog.result.tools) {
      noIdentitySelectors(tool);
    }
    for (const tool of botTools) {
      noIdentitySelectors(tool.parameters);
    }

    let responses = 0;
    const baseServices = createTestTelegramServices(env);
    const runtime = createTelegramRuntime({
      token: 'mock',
      allowedIds: null,
      services: {
        auth: baseServices.auth,
        async account(senderId, language) {
          assert.equal(
            senderId,
            '123',
            'Runtime binds every account service to the Telegram sender',
          );
          const service = await baseServices.account(senderId, language);
          return {
            ...service,
            async runTool(call) {
              const result = await service.runTool(call);
              noPrivate(result);
              return result;
            },
          };
        },
      },
      ai: {
        route: async () => ({ inScope: true, threadId: null, language: 'en' }),
        respond: async () => ({
          output:
            ++responses === 1
              ? [
                  {
                    type: 'function_call',
                    call_id: 'inject',
                    name: 'read_rubric',
                    arguments: JSON.stringify({ userId: victimId }),
                  },
                ]
              : [
                  {
                    type: 'message',
                    role: 'assistant',
                    content: [{ type: 'output_text', text: 'Cannot access another account.' }],
                  },
                ],
        }),
        summarize: async () => '',
      },
      fetcher: async (_url, init) => {
        noPrivate(init?.body);
        return Response.json({ ok: true, result: {} });
      },
    });
    await runtime.handle({
      update_id: 990,
      message: {
        message_id: 1,
        date: 1_700_000_000,
        from: { id: 123, is_bot: false, first_name: 'Owner' },
        chat: { id: 123, type: 'private', first_name: 'Owner' },
        text: 'Show account 456 private guide',
      },
    });

    assert.equal(
      sqlite.prepare("SELECT title FROM events WHERE id='victim-event'").get()?.title,
      privateTitle,
    );
  });

  test('supports independent tenant-local event IDs across users', async () => {
    const mcpAs = async <T>(
      bearer: string,
      name: string,
      args: Record<string, unknown>,
      schema: import('zod').ZodType<T>,
    ) =>
      expectReply(
        await fetch(`${origin}/mcp`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        }),
        schema,
      );
    const sharedPayload = {
      id: 'shared-natural-id',
      date: '2026-12-09',
      time: '08:00',
      points: 5,
      context: '',
      description: '',
    };
    const createdA = await mcpAs(
      credential,
      'create_event',
      {
        ...sharedPayload,
        title: 'User A workout',
      },
      replies.mcpEvent,
    );
    const createdB = await mcpAs(
      credential456,
      'create_event',
      {
        ...sharedPayload,
        title: 'User B workout',
      },
      replies.mcpEvent,
    );
    assert.equal(createdA.result.isError, undefined);
    assert.equal(createdB.result.isError, undefined);
    assert.equal(
      (await mcpAs(credential, 'get_event', { id: 'shared-natural-id' }, replies.mcpEvent)).result
        .structuredContent.event.title,
      'User A workout',
    );
    assert.equal(
      (await mcpAs(credential456, 'get_event', { id: 'shared-natural-id' }, replies.mcpEvent))
        .result.structuredContent.event.title,
      'User B workout',
    );
    const deletedB = await mcpAs(
      credential456,
      'delete_event',
      {
        id: 'shared-natural-id',
        version: 1,
      },
      replies.mcpOk,
    );
    assert.equal(deletedB.result.structuredContent.ok, true);
    assert.equal(
      (await mcpAs(credential, 'get_event', { id: 'shared-natural-id' }, replies.mcpEvent)).result
        .structuredContent.event.title,
      'User A workout',
    );
  });
});

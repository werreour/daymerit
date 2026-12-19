import { expectReply, replies, toolEvent } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { BotStore } from '../../src/server/models/bot.js';
import { ensureUser } from '../helpers/accounts.js';
import { createDirectBotService } from '../../src/server/use-cases/bot/service.js';
import { botToolCallSchema } from '../../src/server/use-cases/bot/tool-definitions.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../../src/shared/config.js';
import { scoreForRule, validateDocument } from '../../src/shared/rubric.js';
import { parse } from '../../src/shared/schemas.js';
import { database } from '../database.js';
import worker, {
  createMemoryRateLimits,
  issueBrowserSession,
  issueTestMcpAccess,
} from '../support.js';

describe('multi-user isolation, MCP CRUD, and range scoring', () => {
  const { DB, sqlite } = database();
  const env = {
    DB,
    ...createMemoryRateLimits().bindings,
    TELEGRAM_BOT_USERNAME: 'TestBot',
    TELEGRAM_BOT_TOKEN: 'test-token',
    ASSETS: { fetch: () => new Response('asset') },
  };
  let user123: Awaited<ReturnType<typeof ensureUser>>;
  let user456: Awaited<ReturnType<typeof ensureUser>>;
  const sessions: Record<string, string> = {};

  beforeAll(async () => {
    user123 = await ensureUser(env, '123');
    user456 = await ensureUser(env, '456');
    sessions['123'] = await issueBrowserSession(env, '123');
    sessions['456'] = await issueBrowserSession(env, '456');
  });

  afterAll(() => {
    sqlite.close();
  });

  const api = async (
    user: string,
    path: string,
    method = 'GET',
    data?: unknown,
    headers: Record<string, string> = {},
  ) =>
    worker.fetch(
      new Request(`https://ritm.test${path}`, {
        method,
        headers: {
          Origin: 'https://ritm.test',
          Cookie: sessions[user] || '',
          'Content-Type': 'application/json',
          ...headers,
        },
        ...(data ? { body: JSON.stringify(data) } : {}),
      }),
      env,
    );

  const event = {
    id: 'owner-event',
    date: '2026-12-05',
    time: '12:00',
    title: 'A walk',
    points: 4,
    context: 'Quiet afternoon',
    description: 'Walked by the river.',
  };

  const range = {
    id: 'walk',
    title: 'Walking',
    unit: 'walk',
    criteria: 'One point for a short walk, up to ten for a long, demanding walk.',
    points: { min: 1, max: 10 },
  };

  test('calendar preferences belong to one account and stale browser defaults cannot replace them', async () => {
    const owner = 'region-owner';
    const other = 'region-other';
    sessions[owner] = await issueBrowserSession(env, owner);
    sessions[other] = await issueBrowserSession(env, other);
    const set = (data: unknown) => api(owner, '/api/profile', 'PATCH', data);
    const calendarFormat = { date: 'mdy', time: '12h', weekStart: 'sunday' };
    const timeZone = 'America/Chicago';
    const saved = await set({ calendarFormat, timeZone });
    assert.equal(saved.status, 200);
    const raced = await set({
      initializeCalendar: true,
      calendarFormat: { date: 'dmy', time: '24h', weekStart: 'monday' },
      timeZone: 'Europe/Lisbon',
    });
    assert.equal((await expectReply(raced, replies.profile)).time_zone, timeZone);
    const invalid = await set({ calendarFormat: { ...calendarFormat, weekStart: 'yesterday' } });
    assert.equal(invalid.status, 400);
    const profile = await expectReply(await api(owner, '/api/profile'), replies.profile);
    assert.deepEqual(profile.calendar_format, calendarFormat);
    assert.equal(profile.time_zone, timeZone);
    assert.equal(
      (await expectReply(await api(other, '/api/profile'), replies.profile)).calendar_format,
      null,
    );
  });
  test('persists theme on the authenticated profile and distinguishes system from unset', async () => {
    const owner = 'theme-owner';
    const other = 'theme-other';
    sessions[owner] = await issueBrowserSession(env, owner);
    sessions[other] = await issueBrowserSession(env, other);
    const profile = async (id: string) =>
      expectReply(await api(id, '/api/profile'), replies.profile);
    assert.equal((await profile(owner)).theme, null);

    const target = { period: 'day', points: 18 };
    const update = await api(owner, '/api/profile', 'PATCH', {
      theme: 'dark',
      language: 'ja',
      timeZone: 'UTC',
      target,
    });
    assert.equal(update.status, 200);
    assert.equal((await expectReply(update, replies.profile)).theme, 'dark');
    const saved = await profile(owner);
    assert.equal(saved.theme, 'dark');
    assert.equal(saved.language, 'ja');
    assert.equal(saved.time_zone, 'UTC');
    assert.deepEqual(saved.target, { ...target, usesDefaultTarget: false });

    for (const theme of [null, 'auto', 'DARK', true, ['light']]) {
      const invalid = await api(owner, '/api/profile', 'PATCH', { theme, language: 'en' });
      assert.equal(invalid.status, 400);
    }
    const forged = await api(owner, '/api/profile', 'PATCH', { theme: 'light', userId: other });
    assert.equal(forged.status, 400);
    const stale = await api(
      owner,
      '/api/profile',
      'PATCH',
      { theme: 'light' },
      {
        [ACCOUNT_PRECONDITION_HEADER]: other,
      },
    );
    assert.equal(stale.status, 409);
    assert.equal((await profile(owner)).theme, 'dark');
    assert.equal((await profile(owner)).language, 'ja');
    assert.equal((await profile(other)).theme, null);

    for (const theme of ['light', 'system']) {
      const changed = await api(owner, '/api/profile', 'PATCH', { theme });
      assert.equal(changed.status, 200);
      assert.equal((await profile(owner)).theme, theme);
    }
    const languageOnly = await api(owner, '/api/profile', 'PATCH', { language: 'es' });
    assert.equal((await expectReply(languageOnly, replies.profile)).theme, 'system');
    assert.equal((await profile(owner)).theme, 'system');
  });

  test('isolates events, rubrics, MCP CRUD/revocation, profiles, bot turns, and cookie identities across users', async () => {
    assert.equal((await api('123', '/api/events', 'POST', event)).status, 201);
    assert.equal((await api('123', '/api/events', 'POST', event)).status, 201);
    for (const method of ['GET', 'PATCH', 'DELETE']) {
      assert.equal(
        (
          await api(
            '456',
            '/api/events/owner-event?version=1',
            method,
            method === 'PATCH' ? { version: 1, title: 'Stolen' } : undefined,
          )
        ).status,
        404,
      );
    }
    // Same user reusing an existing ID with different content is rejected; another user's ID namespace is independent.
    assert.equal(
      (await api('123', '/api/events', 'POST', { ...event, title: 'Different walk' })).status,
      409,
    );
    assert.equal(
      (await api('456', '/api/events', 'POST', { ...event, title: 'Other user walk' })).status,
      201,
    );
    assert.equal(
      (await expectReply(await api('123', '/api/events/owner-event'), replies.event)).event.title,
      'A walk',
    );
    assert.equal(
      (await expectReply(await api('456', '/api/events/owner-event'), replies.event)).event.title,
      'Other user walk',
    );

    validateDocument({ notes: 'Walking rules', rules: [range] });
    assert.equal(scoreForRule(range, 2, 4, 'A medium walk.'), 8);
    assert.throws(() => scoreForRule(range, 1, 11, 'Long walk'));
    assert.throws(() => scoreForRule(range, 1, 3, ''));
    assert.throws(() => scoreForRule(range, 1, undefined, 'Unclear'));
    assert.throws(() =>
      validateDocument({ notes: '', rules: [{ ...range, points: { min: 10, max: 1 } }] }),
    );

    const guide = await expectReply(await api('123', '/api/rubric'), replies.guide);
    assert.equal(
      (
        await api('123', '/api/rubric', 'PUT', {
          version: guide.version,
          document: { notes: 'Owner guide', rules: [range] },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await api('123', '/api/rubric', 'PUT', {
          version: guide.version,
          document: { notes: 'Stale', rules: [] },
        })
      ).status,
      409,
    );
    assert.equal(
      (await expectReply(await api('456', '/api/rubric'), replies.guide)).rules.length,
      0,
    );

    const token = await issueTestMcpAccess(env, '123');
    const mcp = async (method: string, params: unknown, id = 1, key = token.token) =>
      worker.fetch(
        new Request('https://ritm.test/mcp', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        }),
        env,
      );
    assert.equal((await mcp('initialize', { protocolVersion: '2025-11-25' })).status, 200);
    assert.equal(
      (await expectReply(await mcp('tools/list', {}), replies.tools)).result.tools.length,
      9,
    );
    assert.equal((await mcp('tools/list', {}, 1, 'invalid')).status, 401);
    let result = await expectReply(
      await mcp('tools/call', { name: 'create_event', arguments: { ...event, id: 'mcp-event' } }),
      replies.mcpEvent,
    );
    assert.ok(!result.result.isError, JSON.stringify(result));
    assert.equal(
      (
        await expectReply(
          await mcp('tools/call', { name: 'get_event', arguments: { id: 'mcp-event' } }),
          replies.mcpEvent,
        )
      ).result.structuredContent.event.user_id,
      '123',
    );
    assert.equal((await api('456', '/api/events/mcp-event')).status, 404);
    result = await expectReply(
      await mcp('tools/call', {
        name: 'update_event',
        arguments: { id: 'mcp-event', version: 1, changes: { points: 8 } },
      }),
      replies.mcpEvent,
    );
    assert.equal(result.result.structuredContent.event.points, 8);
    const staleDelete = await expectReply(
      await mcp('tools/call', { name: 'delete_event', arguments: { id: 'mcp-event', version: 1 } }),
      replies.mcpError,
    );
    assert.equal(staleDelete.result.isError, true);
    const deletion = await expectReply(
      await mcp('tools/call', { name: 'delete_event', arguments: { id: 'mcp-event', version: 2 } }),
      replies.mcpOk,
    );
    assert.equal(deletion.result.structuredContent.ok, true);
    assert.equal((await api('456', `/api/oauth/connections/${token.id}`, 'DELETE')).status, 200);
    assert.equal((await mcp('tools/list', {})).status, 200, 'Another user cannot revoke the token');
    await api('123', `/api/oauth/connections/${token.id}`, 'DELETE');
    assert.equal(
      (await mcp('tools/list', {})).status,
      401,
      'Revoked tokens immediately stop working',
    );

    const updatedProfile = await api('123', '/api/profile', 'PATCH', { language: 'ja' });
    assert.equal(updatedProfile.status, 200);
    const profileBody = await expectReply(updatedProfile, replies.profile);
    assert.equal(profileBody.language, 'ja');
    assert.equal(profileBody.id, '123');
    assert.equal(typeof profileBody.emailVerified, 'boolean');
    assert.ok('telegram' in profileBody && 'whatsapp' in profileBody && 'email' in profileBody);
    assert.equal(
      (await expectReply(await api('456', '/api/profile'), replies.profile)).language,
      'en',
    );
    assert.equal(
      (await api('123', '/api/profile', 'PATCH', { language: 'unsupported' })).status,
      400,
    );

    // Bot range scoring uses the same isolated guide and enforces the chosen value.
    const bot123 = createDirectBotService(new BotStore(env, user123.id), user123);
    const bot456 = createDirectBotService(new BotStore(env, user456.id), user456);
    await bot123.openTurn({ id: 'range-turn', chatId: '123', text: 'Record walking' });
    const current = await expectReply(await api('123', '/api/rubric'), replies.guide);
    const add = parse(botToolCallSchema, {
      turnId: 'range-turn',
      callId: 'range-call',
      name: 'add_event',
      args: {
        date: '2026-12-06',
        time: '12:00',
        title: 'Walking',
        description: 'A medium walk',
        context: '',
        ruleId: 'walk',
        rubricVersion: current.version,
        quantity: 1,
        unitPoints: 5,
        scoreReason: 'A moderate length walk.',
      },
    });
    const recorded = toolEvent.parse(await bot123.runTool(add));
    assert.equal(recorded.event.points, 5);
    assert.equal('context' in recorded.event, false);
    const stored = await new BotStore(env, '123').calendar.readActivity(recorded.event.id);
    assert.match(stored?.context ?? '', /Scoring:/);
    assert.deepEqual(await bot123.runTool(add), recorded, 'Retry does not create another record');
    assert.equal((await api('456', `/api/events/${recorded.event.id}`)).status, 404);
    await bot123.routeTurn({ id: 'range-turn', threadId: null, language: 'English' });
    const ownTurn = await bot456.openTurn({
      id: 'second-user-turn',
      chatId: '456',
      text: 'My private conversation',
    });
    assert.equal(ownTurn.threads.length, 0);
    await assert.rejects(
      bot456.routeTurn({
        id: 'second-user-turn',
        threadId: 'range-turn',
        language: 'English',
      }),
      { status: 403 },
    );
    await assert.rejects(
      bot456.runTool(
        parse(botToolCallSchema, {
          turnId: 'range-turn',
          callId: 'steal',
          name: 'find_events',
          args: {},
        }),
      ),
      { status: 409 },
    );

    // Browser identities come from the approved cookie, never a caller-supplied user ID.
    const rawCookie = 'a'.repeat(43);
    const timestamp = Date.now();
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash,expires_at,created_at,user_id,approved_at,auth_method) VALUES(?,?,?,?,?,'telegram')`,
      )
      .run(await hash(rawCookie), timestamp + 3600_000, timestamp, '123', timestamp);
    const browser = await worker.fetch(
      new Request('https://ritm.test/api/events', {
        headers: { Cookie: `ritm_browser=${rawCookie}`, 'X-Ritm-User-Id': '456' },
      }),
      env,
    );
    assert.equal(browser.status, 200);
    assert.ok(
      (await expectReply(browser, replies.events)).events.some((item) => item.id === 'owner-event'),
    );
    const stranger = await worker.fetch(
      new Request('https://ritm.test/api/events', { headers: { 'X-Ritm-User-Id': '123' } }),
      env,
    );
    assert.equal(stranger.status, 401);
  });
});

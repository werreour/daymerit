import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import { z } from 'zod';
import {
  DEFAULT_TARGET,
  dailyTarget,
  periodTarget,
  pointTargetSchema,
} from '../../src/shared/targets.js';
import { validateDocument } from '../../src/shared/rubric.js';
import {
  approveEmptyAccountAdoption,
  canAdoptEmptyAccount,
} from '../../src/server/models/linking.js';
import { TargetStore } from '../../src/server/models/targets.js';
import { ensureUser } from '../helpers/accounts.js';
import { mcpRoute } from '../../src/server/http/mcp/endpoint.js';
import { profileRoute } from '../../src/server/http/profile.js';
import { systemPrompt } from '../../src/server/use-cases/bot/xai.js';
import { catalogs, createClientI18n } from '../../src/client/i18n/register.js';
import { SUPPORTED_LANGUAGES, textLanguageTag } from '../../src/shared/i18n/languages.js';
import {
  createTestBotService,
  fixture,
  issueBrowserSession,
  issueTestMcpAccess,
} from '../support.js';

const targetResult = pointTargetSchema.extend({ usesDefaultTarget: z.boolean() });
const date = (value: string) => new Date(`${value}T00:00:00Z`);

describe('proportional targets and default advisory', () => {
  const databases: ReturnType<typeof fixture>[] = [];
  const setup = () => {
    const result = fixture();
    databases.push(result);
    return result;
  };
  afterEach(() => {
    for (const { sqlite } of databases.splice(0)) {
      sqlite.close();
    }
  });

  test('scales daily and weekly goals and respects actual and leap-month lengths', () => {
    assert.equal(periodTarget(DEFAULT_TARGET, date('2026-12-01'), date('2026-12-31')), 620);
    assert.equal(dailyTarget({ period: 'week', points: 140 }, date('2026-12-01')), 20);
    assert.equal(dailyTarget({ period: 'month', points: 290 }, date('2028-02-01')), 10);
    assert.equal(
      periodTarget({ period: 'month', points: 280 }, date('2027-02-01'), date('2027-02-28')),
      280,
    );
    const crossing = periodTarget(
      { period: 'month', points: 280 },
      date('2027-02-27'),
      date('2027-03-05'),
    );
    assert.ok(Math.abs(crossing - (20 + (5 * 280) / 31)) < 0.000001);
    for (const points of [0, -1, Infinity, NaN, 0.001, 100001]) {
      assert.equal(pointTargetSchema.safeParse({ period: 'day', points }).success, false);
    }
    assert.equal(
      pointTargetSchema.safeParse({ period: 'day', points: 20, userId: 'other' }).success,
      false,
    );
  });

  test('web profile saves an explicit default without affecting another account', async () => {
    const { env, fetch } = setup();
    const cookie = await issueBrowserSession(env, 'target-owner');
    await issueBrowserSession(env, 'target-other');
    const response = await fetch('https://ritm.test/api/profile', {
      method: 'PATCH',
      headers: { Cookie: cookie, Origin: 'https://ritm.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: { period: 'day', points: 20 } }),
    });
    assert.equal(response.status, 200);
    const result = z.object({ target: targetResult }).parse(await response.json());
    assert.equal(result.target.usesDefaultTarget, false);
    assert.deepEqual(await new TargetStore(env, 'target-other').read(), DEFAULT_TARGET);
    const injection = await fetch('https://ritm.test/api/profile', {
      method: 'PATCH',
      headers: { Cookie: cookie, Origin: 'https://ritm.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: { period: 'month', points: 300, userId: 'target-other' } }),
    });
    assert.equal(injection.status, 400);
  });

  test('MCP preferences expose the flag, bind writes to the token and enforce read scope', async () => {
    const { env, fetch, sqlite } = setup();
    const owner = await issueTestMcpAccess(env, 'mcp-target-owner');
    await issueBrowserSession(env, 'mcp-target-other');
    const call = (name: string, args: unknown) =>
      fetch('https://ritm.test/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${owner.token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
    const initial = await call('get_preferences', {});
    const preferences = z
      .object({ result: z.object({ structuredContent: z.object({ target: targetResult }) }) })
      .parse(await initial.json());
    assert.equal(preferences.result.structuredContent.target.usesDefaultTarget, true);
    assert.equal((await call('set_point_target', { period: 'week', points: 70 })).status, 200);
    assert.deepEqual(await new TargetStore(env, 'mcp-target-owner').read(), {
      period: 'week',
      points: 70,
      usesDefaultTarget: false,
    });
    assert.deepEqual(await new TargetStore(env, 'mcp-target-other').read(), DEFAULT_TARGET);
    sqlite.prepare("UPDATE oauth_grants SET scope='calendar:read' WHERE id=?").run(owner.id);
    assert.equal((await call('set_point_target', { period: 'day', points: 30 })).status, 403);
  });

  test('bot target changes have durable receipts and do not overwrite a later setting on retry', async () => {
    const { env } = setup();
    const { bot, profile } = await createTestBotService(env, '123456789', 'fr');
    const opened = await bot.openTurn({
      id: 'target-turn',
      chatId: 'target-chat',
      text: 'Keep 20 per day',
    });
    assert.equal(opened.target?.usesDefaultTarget, true);
    const call = {
      turnId: 'target-turn',
      callId: 'target-call',
      name: 'set_point_target' as const,
      args: { period: 'day' as const, points: 20 },
    };
    assert.deepEqual(await bot.runTool(call), {
      period: 'day',
      points: 20,
      usesDefaultTarget: false,
    });
    const store = new TargetStore(env, profile.id);
    await store.save({ period: 'month', points: 300 });
    await bot.runTool(call);
    assert.equal((await store.read()).points, 300);
  });

  test('guide language follows preference only for empty guides and preserves existing content', () => {
    const empty = { notes: '', rules: [], version: 1 };
    const fresh = systemPrompt('English', empty, null, 'UTC', new Date(), {
      language: 'fr',
      target: DEFAULT_TARGET,
    });
    assert.match(fresh, /preferred language: fr/);
    assert.match(fresh, /advisory: do not block activity logging/);
    const existing = { notes: 'Règles personnelles', rules: [], version: 2 };
    validateDocument({ notes: existing.notes, rules: existing.rules });
    const preserved = systemPrompt('Japanese', existing, null, 'UTC', new Date(), {
      language: 'ja',
    });
    assert.match(preserved, /Preserve the existing scoring guide language/);
    assert.equal(preserved.includes('preferred language: ja'), false);
  });

  test('browser titles are localized immediately and follow a later language change', async () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const document = { title: '', documentElement: { lang: '' } };
      const client = await createClientI18n({ search: `?lang=${language}`, document });
      assert.equal(document.title, catalogs[language]['Daymerit — activity calendar']);
      assert.equal(document.documentElement.lang, textLanguageTag(language));
      client.setLanguage('en');
      assert.equal(document.title, catalogs.en['Daymerit — activity calendar']);
    }
  });

  test('fences target writes on account existence across store, profile, MCP and bot receipts', async () => {
    const { env, sqlite } = setup();
    const { bot, profile } = await createTestBotService(env, '987654321', 'en');
    const store = new TargetStore(env, profile.id);
    assert.deepEqual(await store.save({ period: 'day', points: 20 }), {
      period: 'day',
      points: 20,
      usesDefaultTarget: false,
    });
    assert.deepEqual(await store.save({ period: 'day', points: 20 }), {
      period: 'day',
      points: 20,
      usesDefaultTarget: false,
    });
    await bot.openTurn({
      id: 'same-target-turn',
      chatId: 'target-chat',
      text: 'Keep 20 per day',
    });
    assert.deepEqual(
      await bot.runTool({
        turnId: 'same-target-turn',
        callId: 'same-target-call',
        name: 'set_point_target',
        args: { period: 'day', points: 20 },
      }),
      { period: 'day', points: 20, usesDefaultTarget: false },
    );

    const missingStore = new TargetStore(env, 'deleted-user');
    await assert.rejects(missingStore.save({ period: 'week', points: 100 }), { status: 409 });
    assert.equal(
      sqlite
        .prepare('SELECT id FROM users WHERE id=? AND target_period IS NOT NULL')
        .get('deleted-user'),
      undefined,
    );
    sqlite.exec('PRAGMA foreign_keys = OFF');
    try {
      await assert.rejects(missingStore.save({ period: 'week', points: 100 }), { status: 409 });
      assert.equal(
        sqlite
          .prepare('SELECT id FROM users WHERE id=? AND target_period IS NOT NULL')
          .get('deleted-user'),
        undefined,
      );
    } finally {
      sqlite.exec('PRAGMA foreign_keys = ON');
    }

    const staleProfileRequest = new Request('https://ritm.test/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: { period: 'month', points: 300 } }),
    });
    await assert.rejects(
      profileRoute(staleProfileRequest, env, {
        id: 'deleted-user',
        language: 'en',
        theme: null,
        time_zone: null,
        created_at: '2026-12-09 00:00:00',
      }),
      { status: 409 },
    );

    const mcpRequest = new Request('https://ritm.test/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'set_point_target', arguments: { period: 'day', points: 30 } },
      }),
    });
    const mcpResponse = await mcpRoute(mcpRequest, env, {
      user_id: 'deleted-user',
      replayScope: null,
      scope: 'calendar:read calendar:write',
    });
    assert.equal(mcpResponse.status, 200);
    const mcpPayload = z
      .object({
        result: z.object({
          isError: z.literal(true),
          content: z.array(z.object({ type: z.literal('text'), text: z.string() })),
        }),
      })
      .parse(await mcpResponse.json());
    assert.equal(mcpPayload.result.content[0]?.text, 'Account changed or is unavailable.');

    const deletedBot = await createTestBotService(env, '987654322', 'en');
    await deletedBot.bot.openTurn({
      id: 'deleted-target-turn',
      chatId: 'target-chat',
      text: 'Set target to 50',
    });
    for (const fkMode of ['ON', 'OFF'] as const) {
      sqlite.exec(`PRAGMA foreign_keys = ${fkMode}`);
      try {
        if (fkMode === 'ON') {
          assert.throws(
            () => sqlite.prepare('DELETE FROM users WHERE id = ?').run(deletedBot.profile.id),
            /FOREIGN KEY/,
          );
          sqlite.prepare('DELETE FROM bot_turns WHERE user_id=?').run(deletedBot.profile.id);
        }
        sqlite.prepare('DELETE FROM users WHERE id = ?').run(deletedBot.profile.id);
        const beforeOps = sqlite.prepare('SELECT id FROM bot_operations').all().length;
        await assert.rejects(
          deletedBot.bot.runTool({
            turnId: 'deleted-target-turn',
            callId: `deleted-call-${fkMode}`,
            name: 'set_point_target',
            args: { period: 'day', points: 50 },
          }),
          { status: 409 },
        );
        assert.equal(
          sqlite
            .prepare('SELECT id FROM users WHERE id=? AND target_period IS NOT NULL')
            .get(deletedBot.profile.id),
          undefined,
        );
        assert.equal(sqlite.prepare('SELECT id FROM bot_operations').all().length, beforeOps);
      } finally {
        sqlite.exec('PRAGMA foreign_keys = ON');
      }
    }
  });

  test('adoption preflight protects an otherwise empty account linked to another messenger', async () => {
    const { env, sqlite } = setup();
    await ensureUser(env, 'linked-only');
    await ensureUser(env, 'discord-owner');
    sqlite
      .prepare(
        "INSERT INTO linked_accounts (provider, provider_id, user_id) VALUES ('telegram', ?, ?)",
      )
      .run('12345', 'linked-only');
    assert.equal(await canAdoptEmptyAccount(env, 'linked-only', 'discord-owner'), false);
  });

  test('preserves accounts with custom targets during adoption preflight and orphan cleanup', async () => {
    const { env, sqlite } = setup();
    await ensureUser(env, 'target-only');
    await ensureUser(env, 'tg-owner');
    assert.equal(await canAdoptEmptyAccount(env, 'target-only', 'tg-owner'), true);

    sqlite.prepare("UPDATE users SET service=1 WHERE id='target-only'").run();
    assert.equal(await canAdoptEmptyAccount(env, 'target-only', 'tg-owner'), false);
    sqlite.prepare("UPDATE users SET service=0 WHERE id='target-only'").run();
    await new TargetStore(env, 'target-only').save({ period: 'day', points: 20 });
    assert.equal(await canAdoptEmptyAccount(env, 'target-only', 'tg-owner'), false);

    const now = Date.now();
    sqlite
      .prepare(
        `INSERT INTO auth_requests(
          session_hash, request_hash, status, pending_until, expires_at, created_at,
          approved_at, sender_id, metadata, user_id, purpose, target_user_id, provider
        ) VALUES(?, ?, 'approved', ?, ?, ?, ?, ?, '{}', ?, 'link', ?, 'telegram')`,
      )
      .run(
        'cookie-target-cleanup',
        'req-target-cleanup',
        now + 600_000,
        now + 3600_000,
        now,
        now,
        '555123',
        'tg-owner',
        'target-only',
      );
    for (const fkMode of ['ON', 'OFF'] as const) {
      sqlite.exec(`PRAGMA foreign_keys = ${fkMode}`);
      try {
        await approveEmptyAccountAdoption(
          env,
          'req-target-cleanup',
          'target-only',
          'tg-owner',
          '555123',
          'expired-proof',
        );
        assert.ok(sqlite.prepare('SELECT id FROM users WHERE id = ?').get('target-only'));
        assert.ok(
          sqlite.prepare('SELECT user_id FROM user_rubrics WHERE user_id = ?').get('target-only'),
        );
        assert.ok(
          sqlite.prepare('SELECT calendar_revision FROM users WHERE id=?').get('target-only'),
        );
        assert.deepEqual(await new TargetStore(env, 'target-only').read(), {
          period: 'day',
          points: 20,
          usesDefaultTarget: false,
        });
      } finally {
        sqlite.exec('PRAGMA foreign_keys = ON');
      }
    }
  });
});

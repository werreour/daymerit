import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import { z } from 'zod';
import { hash } from '../src/server/core/crypto.js';
import { BotStore } from '../src/server/models/bot.js';
import { claimShortcutTurnLease } from '../src/server/models/shortcuts.js';
import { deleteAccount, ensureUser } from '../src/server/models/users.js';
import { app } from '../src/server/routes.js';
import { openBotTurn } from '../src/server/use-cases/bot/handlers.js';
import {
  SHORTCUT_TOKEN_PATTERN,
  shortcutIssueSchema,
  shortcutMessageResponseSchema,
  shortcutStatusSchema,
} from '../src/shared/shortcut-api.js';
import { fixture, issueTestMcpAccess } from './support.js';

const origin = 'https://ritm.test';

function mockXaiResponses(
  responses: Array<{
    output: unknown[];
  }>,
  onCall?: (callIndex: number, init?: RequestInit) => Promise<void> | void,
): () => void {
  const originalFetch = globalThis.fetch;
  let index = 0;
  globalThis.fetch = async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url !== 'https://api.x.ai/v1/responses') {
      throw new Error('Unexpected network request in Shortcuts test');
    }
    const callIndex = index;
    const next = responses[callIndex];
    index += 1;
    if (onCall) {
      await onCall(callIndex, _init);
    }
    if (!next) {
      throw new Error(`Unexpected xAI request #${index}`);
    }
    return new Response(JSON.stringify(next), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return () => {
    globalThis.fetch = originalFetch;
  };
}

function runTurnResponses(guideVersion: number) {
  return [
    {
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
                language: 'en',
              }),
            },
          ],
        },
      ],
    },
    {
      output: [
        {
          type: 'function_call',
          call_id: 'call-1',
          name: 'add_event',
          arguments: JSON.stringify({
            date: '2026-12-10',
            time: '19:30',
            title: 'Evening run 7 km',
            ruleId: 'run',
            rubricVersion: guideVersion,
            quantity: 1,
            context: 'Ran in the rain.',
            description: 'Logged via Apple Shortcut.',
          }),
        },
      ],
    },
    {
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'output_text',
              text: 'Logged +8 for Evening run 7 km.',
            },
          ],
        },
      ],
    },
    {
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'output_text',
              text: 'User logged an evening 7 km run for +8 points.',
            },
          ],
        },
      ],
    },
  ];
}

describe('Apple Shortcuts & Siri tokens and message endpoint', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length) {
      cleanups.pop()?.();
    }
  });

  async function setupAuthenticatedFixture(
    userId = 'shortcut-user-1',
    approvedAtOffsetSeconds = 0,
  ) {
    const ctx = fixture();
    cleanups.push(() => ctx.sqlite.close());
    ctx.env.XAI_API_KEY = 'test-xai-key';
    await ensureUser(ctx.env, userId, 'en');
    ctx.sqlite.prepare('UPDATE users SET terms_accepted=1 WHERE id=?').run(userId);
    const cookie = `s${userId
      .replace(/[^a-zA-Z0-9]/g, '')
      .padEnd(42, '0')
      .slice(0, 42)}`;
    const now = Math.floor(Date.now() / 1000);
    ctx.sqlite
      .prepare(
        `INSERT INTO browser_sessions
          (cookie_hash,request_hash,status,pending_until,expires_at,created_at,approved_at,metadata,user_id)
         VALUES(?,?,'approved',?,?,?,?,'{}',?)`,
      )
      .run(
        await hash(cookie),
        `req-${userId}`,
        now + 600,
        now + 3600,
        now,
        now + approvedAtOffsetSeconds,
        userId,
      );
    return { ...ctx, userId, cookie };
  }

  test('issues, rotates, and revokes one token per account and enforces auth and recent-session boundaries', async () => {
    const { env, fetch, sqlite, userId, cookie } =
      await setupAuthenticatedFixture('shortcut-lifecycle');
    const browserHeaders = {
      Origin: origin,
      Cookie: `ritm_browser=${cookie}`,
    };

    // Shortcut status is served through GET /api/profile; GET /api/account/shortcut is not exposed.
    const removedGet = await fetch(`${origin}/api/account/shortcut`, {
      headers: { Cookie: `ritm_browser=${cookie}` },
    });
    assert.equal(removedGet.status, 404);

    const initialProfileRes = await fetch(`${origin}/api/profile`, {
      headers: { Cookie: `ritm_browser=${cookie}` },
    });
    assert.equal(initialProfileRes.status, 200);
    const initialProfile = (await initialProfileRes.json()) as { shortcut: unknown };
    assert.deepEqual(shortcutStatusSchema.parse(initialProfile.shortcut), {
      configured: false,
      createdAt: null,
      lastUsedAt: null,
    });

    // POST without Origin is rejected on browser management endpoint.
    const noOriginRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: { Cookie: `ritm_browser=${cookie}` },
    });
    assert.equal(noOriginRes.status, 403);

    const createRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: browserHeaders,
    });
    assert.equal(createRes.status, 200);
    const created = shortcutIssueSchema.parse(await createRes.json());
    assert.match(created.token, SHORTCUT_TOKEN_PATTERN);

    // Shortcut token cannot access /mcp or /api/* browser endpoints.
    const onMcp = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${created.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(onMcp.status, 401);

    const onCalendar = await fetch(`${origin}/api/calendar?month=2026-12`, {
      headers: { Authorization: `Bearer ${created.token}` },
    });
    assert.equal(onCalendar.status, 401);

    // Browser cookies and MCP OAuth tokens are rejected on /shortcuts/message.
    const mcpIssued = await issueTestMcpAccess(env, userId);
    for (const headers of [
      { Cookie: `ritm_browser=${cookie}` },
      { Authorization: `Bearer ${mcpIssued.token}` },
      { Authorization: 'Bearer invalid-token' },
    ]) {
      const denied = await fetch(`${origin}/shortcuts/message`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Ran 5 km' }),
      });
      assert.equal(denied.status, 401);
    }

    // Forged cross-origin Origin header is rejected even with a valid token.
    const crossOrigin = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        Authorization: `Bearer ${created.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Ran 5 km' }),
    });
    assert.equal(crossOrigin.status, 403);

    // GET on /shortcuts/message returns 405 with Allow: POST.
    const wrongMethod = await fetch(`${origin}/shortcuts/message`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${created.token}` },
    });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('Allow'), 'POST');

    // Rotating invalidates the previous token immediately.
    const rotateRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: browserHeaders,
    });
    assert.equal(rotateRes.status, 200);
    const rotated = shortcutIssueSchema.parse(await rotateRes.json());
    assert.notEqual(rotated.token, created.token);

    const staleAttempt = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${created.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Ran 5 km' }),
    });
    assert.equal(staleAttempt.status, 401);

    // Stale browser session (>15 min) cannot rotate a token, but can still revoke immediately.
    const staleApprovedAt = Math.floor(Date.now() / 1000) - 16 * 60;
    sqlite
      .prepare('UPDATE browser_sessions SET approved_at = ? WHERE user_id = ?')
      .run(staleApprovedAt, userId);

    const staleRotate = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: browserHeaders,
    });
    assert.equal(staleRotate.status, 401);

    const revokeRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'DELETE',
      headers: browserHeaders,
    });
    assert.equal(revokeRes.status, 200);
    assert.deepEqual(shortcutStatusSchema.parse(await revokeRes.json()), {
      configured: false,
      createdAt: null,
      lastUsedAt: null,
    });

    const revokedAttempt = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${rotated.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Ran 5 km' }),
    });
    assert.equal(revokedAttempt.status, 401);
  });

  test('a monthly Siri recap returns one spoken reply without Telegram tools or a second message', async () => {
    const { fetch, cookie, sqlite, userId } = await setupAuthenticatedFixture('shortcut-recap');
    sqlite
      .prepare(
        'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run('one', '2026-12-10', '10:00', 'Swimming', 8, 'Pool', '', userId);
    const issue = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: `ritm_browser=${cookie}` },
    });
    const issued = shortcutIssueSchema.parse(await issue.json());
    const speech = 'За декабрь у тебя восемь баллов. Все их принесла тренировка в бассейне.';
    const message = (text: string) => ({
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
    });
    const restore = mockXaiResponses(
      [
        message(JSON.stringify({ inScope: true, threadId: null, language: 'ru' })),
        {
          output: [
            {
              type: 'function_call',
              name: 'find_events',
              call_id: 'december',
              arguments: JSON.stringify({ from: '2026-12-01', to: '2026-12-31' }),
            },
          ],
        },
        message(speech),
        message('December recap.'),
      ],
      (index, init) => {
        assert.ok(typeof init?.body === 'string');
        if (index === 0) {
          assert.doesNotMatch(init.body, /"recap":/);
        } else if (index === 1 || index === 2) {
          assert.doesNotMatch(init.body, /period_stats|batch_events|calendar_recap/);
          assert.match(init.body, /find_events/);
        }
      },
    );
    cleanups.push(restore);
    const response = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${issued.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'что было за месяц', timeZone: 'Europe/Lisbon' }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { reply: speech, links: [] });
  });

  test('logs an activity, auto-sets timezone, supports Idempotency-Key replay, and rejects invalid inputs', async () => {
    const { env, fetch, sqlite, userId, cookie } = await setupAuthenticatedFixture('shortcut-flow');
    env.STATS_ACCOUNT_ID = '123';
    const currentGuideRes = await fetch(`${origin}/api/rubric`, {
      headers: { Cookie: `ritm_browser=${cookie}` },
    });
    assert.equal(currentGuideRes.status, 200);
    const currentGuide = (await currentGuideRes.json()) as { version: number };
    const putGuideRes = await fetch(`${origin}/api/rubric`, {
      method: 'PUT',
      headers: {
        Origin: origin,
        Cookie: `ritm_browser=${cookie}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        version: currentGuide.version,
        document: {
          notes: 'Daily base: 20 points.',
          rules: [
            {
              id: 'run',
              title: 'Run',
              unit: 'session',
              points: 8,
              criteria: 'Running outdoors or treadmill.',
            },
          ],
        },
      }),
    });
    assert.equal(putGuideRes.status, 200);
    const savedGuide = (await putGuideRes.json()) as { version: number };

    const issueRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: `ritm_browser=${cookie}` },
    });
    const issued = shortcutIssueSchema.parse(await issueRes.json());

    // Invalid timeZone and malformed Idempotency-Key fail with 400 before touching state.
    const badTz = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Ran 7 km', timeZone: 'Mars/Olympus' }),
    });
    assert.equal(badTz.status, 400);

    const badIdempotency = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'bad key with spaces!',
      },
      body: JSON.stringify({ text: 'Ran 7 km' }),
    });
    assert.equal(badIdempotency.status, 400);

    const restoreFetch = mockXaiResponses(
      runTurnResponses(savedGuide.version).map((item) => ({
        ...item,
        usage: { cost_in_usd_ticks: 12345 },
      })),
    );
    cleanups.push(restoreFetch);

    const msgRes = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'siri-req-001',
      },
      body: JSON.stringify({
        text: 'Ran 7 km in the rain',
        timeZone: 'Europe/Madrid',
      }),
    });
    assert.equal(msgRes.status, 200);
    assert.equal(msgRes.headers.get('Cache-Control'), 'no-store');
    const body = shortcutMessageResponseSchema.parse(await msgRes.json());
    assert.equal(body.reply, 'Logged +8 for Evening run 7 km.');
    assert.deepEqual(body.links, [`${origin}/day/2026-12-10/review`]);

    // Replay with the same Idempotency-Key returns the delivered reply without invoking xAI again or duplicating the event.
    const replayRes = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'siri-req-001',
      },
      body: JSON.stringify({
        text: 'Ran 7 km in the rain',
        timeZone: 'Europe/Madrid',
      }),
    });
    assert.equal(replayRes.status, 200);
    const replayed = shortcutMessageResponseSchema.parse(await replayRes.json());
    assert.equal(replayed.reply, body.reply);
    assert.deepEqual(
      {
        ...sqlite
          .prepare('SELECT channel,additions,usd_ticks FROM daily_usage WHERE user_id=?')
          .get(userId),
      },
      { channel: 'shortcuts', additions: 1, usd_ticks: 4 * 12345 },
    );

    const savedEvents = sqlite
      .prepare('SELECT title, points FROM events WHERE user_id = ?')
      .all(userId) as Array<{ title: string; points: number }>;
    assert.equal(savedEvents.length, 1);
    assert.deepEqual({ ...savedEvents[0] }, { title: 'Evening run 7 km', points: 8 });

    const savedUser = sqlite.prepare('SELECT time_zone FROM users WHERE id = ?').get(userId) as
      { time_zone: string | null } | undefined;
    assert.equal(savedUser?.time_zone, 'Europe/Madrid');

    const profileAfter = (await (
      await fetch(`${origin}/api/profile`, {
        headers: { Cookie: `ritm_browser=${cookie}` },
      })
    ).json()) as { shortcut: unknown };
    const statusAfter = shortcutStatusSchema.parse(profileAfter.shortcut);
    assert.equal(statusAfter.configured, true);
    assert.notEqual(statusAfter.lastUsedAt, null);
  });

  test('enforces single-turn lease, mid-turn revocation, unverified-email block, 503 check, and account deletion cascade', async () => {
    const { env, fetch, sqlite, userId, cookie } =
      await setupAuthenticatedFixture('shortcut-edge-cases');
    const issueRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: `ritm_browser=${cookie}` },
    });
    const issued = shortcutIssueSchema.parse(await issueRes.json());

    // Missing XAI_API_KEY fails cleanly with 503 without mutating timezone.
    env.XAI_API_KEY = '';
    const unconfigured = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Walked 20 min', timeZone: 'Europe/Madrid' }),
    });
    assert.equal(unconfigured.status, 503);
    const tzAfter503 = sqlite.prepare('SELECT time_zone FROM users WHERE id = ?').get(userId) as
      { time_zone: string | null } | undefined;
    assert.equal(tzAfter503?.time_zone, null);
    env.XAI_API_KEY = 'test-xai-key';

    // Concurrent turn lease rejects overlapping requests with 429 and Retry-After.
    assert.equal(await claimShortcutTurnLease(env, userId, 60), true);
    const beforeBusy = sqlite.prepare('SELECT * FROM request_limits ORDER BY key').all();
    const busyRes = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Walked 20 min' }),
    });
    assert.deepEqual(sqlite.prepare('SELECT * FROM request_limits ORDER BY key').all(), beforeBusy);
    assert.equal(busyRes.status, 429);
    assert.equal(busyRes.headers.get('Retry-After'), '5');
    sqlite.prepare('DELETE FROM request_limits WHERE key = ?').run(`shortcut-inflight:${userId}`);

    // A real exhausted usage window must release the acquired lease too.
    const exhaustedKey = await hash(`shortcut-user-min:${userId}`);
    sqlite
      .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,12,unixepoch()+60)')
      .run(exhaustedKey);
    const denied = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${issued.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Walked 20 min' }),
    });
    assert.equal(denied.status, 429);
    assert.equal(
      sqlite
        .prepare('SELECT key FROM request_limits WHERE key=?')
        .get(`shortcut-inflight:${userId}`),
      undefined,
    );
    sqlite.prepare('DELETE FROM request_limits WHERE key=?').run(exhaustedKey);

    // Revoking a token mid-turn aborts before further xAI calls succeed.
    const restoreRevokeMock = mockXaiResponses(
      [
        {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({ inScope: true, threadId: null, language: 'en' }),
                },
              ],
            },
          ],
        },
        {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Should never be returned.' }],
            },
          ],
        },
      ],
      (callIndex) => {
        if (callIndex === 0) {
          sqlite.prepare('DELETE FROM shortcut_tokens WHERE user_id = ?').run(userId);
        }
      },
    );
    cleanups.push(restoreRevokeMock);

    const midTurnRevoked = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Walked 20 min' }),
    });
    assert.equal(midTurnRevoked.status, 401);

    // Re-issue token, then verify unverified email blocks shortcut token access.
    const reissued = shortcutIssueSchema.parse(
      await (
        await fetch(`${origin}/api/account/shortcut`, {
          method: 'POST',
          headers: { Origin: origin, Cookie: `ritm_browser=${cookie}` },
        })
      ).json(),
    );
    sqlite
      .prepare(
        `INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at)
         VALUES(?,?,?,?,?,NULL)`,
      )
      .run(userId, 'unverified@example.test', 'hash', 'salt', 1);
    const blocked = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${reissued.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Walked 20 min' }),
    });
    assert.equal(blocked.status, 401);

    // Deleting the account cleans up shortcut_tokens cleanly.
    await deleteAccount(env, userId);
    const remaining = sqlite
      .prepare('SELECT user_id FROM shortcut_tokens WHERE user_id = ?')
      .get(userId);
    assert.equal(remaining, undefined);
  });

  test('openBotTurn passes only the single latest thread and drops threads older than 24 hours', async () => {
    const { env, sqlite, userId } = await setupAuthenticatedFixture('shortcut-thread-window');
    const profile = {
      id: userId,
      language: 'en',
      theme: 'dark' as const,
      time_zone: 'UTC',
      created_at: '2026-01-01 00:00:00',
    };
    const store = new BotStore(env, userId);
    const chatId = `shortcut:${userId}`;

    const formatUtc = (offsetMs: number) =>
      new Date(Date.now() + offsetMs).toISOString().slice(0, 19).replace('T', ' ');

    // Two recent threads: superseded older thread must never reach the router.
    sqlite
      .prepare(
        'INSERT INTO bot_threads(id, chat_id, language, summary, updated_at, user_id) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('old-thread', chatId, 'en', 'Old superseded topic', formatUtc(-2 * 3600_000), userId);
    sqlite
      .prepare(
        'INSERT INTO bot_threads(id, chat_id, language, summary, updated_at, user_id) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run('latest-thread', chatId, 'en', 'Current active topic', formatUtc(-5 * 60_000), userId);
    sqlite
      .prepare(
        'INSERT INTO bot_turns(id, chat_id, user_id, user_text, reply, thread_id, delivered, memory_saved) VALUES(?, ?, ?, ?, ?, ?, 1, 1)',
      )
      .run('t-old', chatId, userId, 'Ran 5 km', 'Logged +8', 'old-thread');
    sqlite
      .prepare(
        'INSERT INTO bot_turns(id, chat_id, user_id, user_text, reply, thread_id, delivered, memory_saved) VALUES(?, ?, ?, ?, ?, ?, 1, 1)',
      )
      .run('t-latest', chatId, userId, 'Played guitar', 'How many points?', 'latest-thread');

    const recentOpened = await openBotTurn(store, profile, {
      id: 't-next-1',
      chatId,
      text: '5 points',
    });
    assert.deepEqual(recentOpened.profile, { language: 'en', time_zone: 'UTC' });
    assert.deepEqual(
      recentOpened.threads.map((thread) => thread.id),
      ['latest-thread'],
    );
    assert.deepEqual(recentOpened.recent, [
      { user_text: 'Played guitar', reply: 'How many points?' },
    ]);

    // Thread older than 24 hours is excluded completely before reaching the router.
    sqlite
      .prepare('UPDATE bot_threads SET updated_at = ? WHERE user_id = ?')
      .run(formatUtc(-25 * 3600_000), userId);
    const staleOpened = await openBotTurn(store, profile, {
      id: 't-next-2',
      chatId,
      text: 'New day activity',
    });
    assert.deepEqual(staleOpened.threads, []);
    assert.deepEqual(staleOpened.recent, []);

    // Numeric Telegram chatId follows the same single-latest-thread + 24-hour cutoff.
    const telegramChatId = '987654321';
    sqlite
      .prepare(
        'INSERT INTO bot_threads(id, chat_id, language, summary, updated_at, user_id) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run(
        'tg-stale',
        telegramChatId,
        'en',
        'Stale Telegram topic',
        formatUtc(-26 * 3600_000),
        userId,
      );
    const staleTelegram = await openBotTurn(store, profile, {
      id: 'tg-turn-1',
      chatId: telegramChatId,
      text: 'Morning run',
    });
    assert.deepEqual(staleTelegram.threads, []);
    assert.deepEqual(staleTelegram.recent, []);
  });

  test('defers thread summarization to ExecutionContext.waitUntil while holding the per-user lease', async () => {
    const { env, fetch, sqlite, userId, cookie } =
      await setupAuthenticatedFixture('shortcut-waituntil');
    const issueRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: `ritm_browser=${cookie}` },
    });
    const issued = shortcutIssueSchema.parse(await issueRes.json());

    const turnRowSchema = z.object({ delivered: z.number(), memory_saved: z.number() });
    const summaryRowSchema = z.object({ summary: z.string() });
    let releaseSummary: () => void = () => {};
    const summaryGate = new Promise<void>((resolve) => {
      releaseSummary = resolve;
    });
    const responses = [
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ inScope: true, threadId: null, language: 'en' }),
              },
            ],
          },
        ],
      },
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Your day looks solid so far.' }],
          },
        ],
      },
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'User asked about their day.' }],
          },
        ],
      },
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ inScope: true, threadId: null, language: 'en' }),
              },
            ],
          },
        ],
      },
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Logged next turn cleanly.' }],
          },
        ],
      },
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Follow-up turn saved.' }],
          },
        ],
      },
    ];
    const restoreFetch = mockXaiResponses(responses, async (callIndex) => {
      if (callIndex === 2) {
        await summaryGate;
      }
    });
    cleanups.push(restoreFetch);

    const backgroundTasks: Promise<unknown>[] = [];
    const execCtx: NonNullable<Parameters<typeof app.fetch>[2]> = {
      waitUntil(promise: Promise<unknown>) {
        backgroundTasks.push(promise);
      },
      passThroughOnException() {},
      props: {},
    };

    const request = new Request(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Tell me about my day' }),
    });
    const response = await app.fetch(request, env, execCtx);
    assert.equal(response.status, 200);
    const body = shortcutMessageResponseSchema.parse(await response.json());
    assert.equal(body.reply, 'Your day looks solid so far.');
    assert.equal(backgroundTasks.length, 1);

    // Before background task resolves, memory_saved is still 0 and the turn lease stays held.
    const beforeRow = turnRowSchema.parse(
      sqlite.prepare('SELECT delivered, memory_saved FROM bot_turns WHERE user_id = ?').get(userId),
    );
    assert.equal(beforeRow.delivered, 1);
    assert.equal(beforeRow.memory_saved, 0);

    const overlapping = await app.fetch(
      new Request(`${origin}/shortcuts/message`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${issued.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'Immediate follow-up' }),
      }),
      env,
      execCtx,
    );
    assert.equal(overlapping.status, 429);
    assert.equal(overlapping.headers.get('Retry-After'), '5');

    releaseSummary();
    await Promise.all(backgroundTasks);

    const afterRow = turnRowSchema.parse(
      sqlite.prepare('SELECT delivered, memory_saved FROM bot_turns WHERE user_id = ?').get(userId),
    );
    assert.equal(afterRow.memory_saved, 1);
    const threadRow = summaryRowSchema.parse(
      sqlite.prepare('SELECT summary FROM bot_threads WHERE user_id = ?').get(userId),
    );
    assert.equal(threadRow.summary, 'User asked about their day.');

    // Once background memory completes, the lease is released and subsequent turns succeed.
    const followUp = await app.fetch(
      new Request(`${origin}/shortcuts/message`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${issued.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'Next turn after lease release' }),
      }),
      env,
      execCtx,
    );
    assert.equal(followUp.status, 200);
    await Promise.all(backgroundTasks);
  });

  test('revoking shortcut token aborts deferred summarization and still releases the lease', async () => {
    const { env, fetch, sqlite, userId, cookie } = await setupAuthenticatedFixture(
      'shortcut-waituntil-revoke',
    );
    const issueRes = await fetch(`${origin}/api/account/shortcut`, {
      method: 'POST',
      headers: { Origin: origin, Cookie: `ritm_browser=${cookie}` },
    });
    const issued = shortcutIssueSchema.parse(await issueRes.json());

    const turnRowSchema = z.object({ delivered: z.number(), memory_saved: z.number() });
    const summaryRowSchema = z.object({ summary: z.string() });
    let xaiCalls = 0;
    const responses = [
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ inScope: true, threadId: null, language: 'en' }),
              },
            ],
          },
        ],
      },
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Logged before revocation.' }],
          },
        ],
      },
      {
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'Should never be called.' }],
          },
        ],
      },
    ];
    const restoreFetch = mockXaiResponses(responses, () => {
      xaiCalls += 1;
    });
    cleanups.push(restoreFetch);

    // Revoke token as soon as the turn finishes delivering and hands off to waitUntil.
    const deferredTasks: Array<Promise<unknown>> = [];
    const execCtx: NonNullable<Parameters<typeof app.fetch>[2]> = {
      waitUntil(promise: Promise<unknown>) {
        sqlite.prepare('DELETE FROM shortcut_tokens WHERE user_id = ?').run(userId);
        deferredTasks.push(promise);
      },
      passThroughOnException() {},
      props: {},
    };

    const response = await app.fetch(
      new Request(`${origin}/shortcuts/message`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${issued.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'Log and revoke immediately' }),
      }),
      env,
      execCtx,
    );
    assert.equal(response.status, 200);
    assert.equal(deferredTasks.length, 1);

    await Promise.all(deferredTasks);

    // Summarize call never reached xAI, memory_saved stayed 0, and summary stayed empty.
    assert.equal(xaiCalls, 2);
    const turnRow = turnRowSchema.parse(
      sqlite.prepare('SELECT delivered, memory_saved FROM bot_turns WHERE user_id = ?').get(userId),
    );
    assert.equal(turnRow.delivered, 1);
    assert.equal(turnRow.memory_saved, 0);
    const threadRow = summaryRowSchema.parse(
      sqlite.prepare('SELECT summary FROM bot_threads WHERE user_id = ?').get(userId),
    );
    assert.equal(threadRow.summary, '');

    // Turn lease was still released despite the aborted background task.
    const leaseCanBeClaimed = await claimShortcutTurnLease(env, userId, 60);
    assert.equal(leaseCanBeClaimed, true);
  });
});

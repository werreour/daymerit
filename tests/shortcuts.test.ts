import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import { hash } from '../src/server/core/crypto.js';
import { claimShortcutTurnLease } from '../src/server/models/shortcuts.js';
import { deleteAccount, ensureUser } from '../src/server/models/users.js';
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
  onCall?: (callIndex: number) => Promise<void> | void,
): () => void {
  const originalFetch = globalThis.fetch;
  let index = 0;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url !== 'https://api.x.ai/v1/responses') {
      return originalFetch(input, init);
    }
    const callIndex = index;
    const next = responses[callIndex];
    index += 1;
    if (onCall) {
      await onCall(callIndex);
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

  test('logs an activity, auto-sets timezone, supports Idempotency-Key replay, and rejects invalid inputs', async () => {
    const { fetch, sqlite, userId, cookie } = await setupAuthenticatedFixture('shortcut-flow');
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

    const restoreFetch = mockXaiResponses(runTurnResponses(savedGuide.version));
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
    assert.deepEqual(body.links, [
      `${origin}/?view=day&date=2026-12-10&screen=period&month=2026-12`,
    ]);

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
    const busyRes = await fetch(`${origin}/shortcuts/message`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${issued.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Walked 20 min' }),
    });
    assert.equal(busyRes.status, 429);
    assert.equal(busyRes.headers.get('Retry-After'), '5');
    sqlite.prepare('DELETE FROM request_limits WHERE key = ?').run(`shortcut-inflight:${userId}`);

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
});

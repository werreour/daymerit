import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { ensureUser } from '../helpers/accounts.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { telegramLinkConsent } from '../../src/server/use-cases/bot/language.js';
import { createTelegramRuntime } from '../../src/server/use-cases/bot/runtime.js';
import { createTestTelegramServices, fixture, sqlRow } from '../support.js';

describe('review regressions', () => {
  const { env, sqlite, fetch } = fixture();
  const origin = 'https://ritm.test';
  const now = Date.now();
  const emailId = 'acct_populated';

  afterAll(() => {
    sqlite.close();
  });

  const call = (path: string, data?: unknown, cookie?: string) =>
    fetch(origin + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });

  test('renders Telegram link consent verbatim across all 10 locales without regex replacement bugs', () => {
    for (const language of ['en', 'zh', 'es', 'fr', 'pt', 'ru', 'de', 'ja', 'it', 'uk']) {
      assert.ok(
        telegramLinkConsent(language, 'owner$&@example.test').includes('owner$&@example.test'),
      );
    }
  });

  test('links Telegram onto populated email account without orphan users, handles login/deny, malformed URLs, and missing rubric', async () => {
    await ensureUser(env, emailId);
    sqlite
      .prepare(
        "INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at,password_scheme) VALUES(?,?,?,?,?,?,'pbkdf2-hmac-v1')",
      )
      .run(emailId, 'review@example.test', 'hash', 'salt', now, now);
    sqlite
      .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
      .run('owned', '2026-12-08', '10:00', 'Existing activity', 5, emailId);
    const browser = 'b'.repeat(43);
    const cookie = `ritm_browser=${browser}`;
    sqlite
      .prepare(
        `INSERT INTO browser_sessions(cookie_hash,expires_at,created_at,approved_at,user_id,auth_method) VALUES(?,?,?,?,?,'email')`,
      )
      .run(await hash(browser), now + 3600_000, now, now, emailId);
    env.TELEGRAM_BOT_USERNAME = '@TestBot';
    const link = await expectReply(await call('/api/account/telegram', {}, cookie), replies.link);
    assert.ok(link.botUrl.startsWith('https://t.me/TestBot?'));
    const notices: string[] = [];
    const runtime = createTelegramRuntime({
      token: 'mock',
      allowedIds: null,
      services: createTestTelegramServices(env),
      fetcher: async (_url, init) => {
        if (typeof init?.body === 'string') {
          notices.push(init.body);
        }
        return Response.json({ ok: true, result: {} });
      },
    });
    await runtime.handle({
      update_id: 1,
      message: {
        chat: { id: 777, type: 'private' },
        from: { id: 777 },
        text: `/start auth_${link.challenge}`,
      },
    });
    assert.ok(
      notices.some(
        (text) =>
          text.includes('review@example.test') && text.includes('password access your calendar'),
      ),
      'Telegram link consent identifies the email receiving access',
    );
    assert.equal(
      sqlite.prepare("SELECT * FROM users WHERE id='777'").get(),
      undefined,
      'Opening a Telegram approval does not register a new account',
    );

    assert.equal((await inspectTelegramAuth(env, link.challenge, '777')).status, 'pending');
    const approval = await decideTelegramAuth(env, link.challenge, '777', 'approve');
    assert.equal(approval.status, 'approved');
    assert.equal(
      sqlRow(sqlite.prepare("SELECT user_id FROM linked_accounts WHERE provider_id='777'").get())
        .user_id,
      emailId,
    );
    assert.equal(
      sqlite.prepare("SELECT * FROM users WHERE id='777'").get(),
      undefined,
      'Linking does not create an orphan Telegram account',
    );
    assert.equal(
      sqlRow(sqlite.prepare("SELECT user_id FROM events WHERE id='owned'").get()).user_id,
      emailId,
    );

    // Signing in through that linked Telegram identity must retain the canonical account.
    const login = await expectReply(await call('/api/auth/request', {}), replies.login, 201);
    const loginChallenge = new URL(login.botUrl).searchParams.get('start')!.slice(5);
    await inspectTelegramAuth(env, loginChallenge, '777');
    assert.equal(
      (await decideTelegramAuth(env, loginChallenge, '777', 'approve')).status,
      'approved',
    );
    assert.equal(sqlite.prepare("SELECT * FROM users WHERE id='777'").get(), undefined);
    const denied = await expectReply(await call('/api/auth/request', {}), replies.login, 201);
    const denyChallenge = new URL(denied.botUrl).searchParams.get('start')!.slice(5);
    await inspectTelegramAuth(env, denyChallenge, '778');
    assert.equal((await decideTelegramAuth(env, denyChallenge, '778', 'deny')).status, 'denied');
    assert.equal(
      sqlite.prepare("SELECT * FROM users WHERE id='778'").get(),
      undefined,
      'Deny never registers an account',
    );
    assert.equal((await call('/api/events/%E0%A4%A', undefined, cookie)).status, 400);
    sqlite.prepare('DELETE FROM user_rubrics WHERE user_id=?').run(emailId);
    assert.equal((await call('/api/rubric', undefined, cookie)).status, 404);
  });
});

import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { linkCopy } from '../../src/shared/i18n/bot-links.js';
import { SUPPORTED_LANGUAGES } from '../../src/shared/i18n/languages.js';
import {
  accountReply,
  type CommandReply,
} from '../../src/server/use-cases/bot/account-commands.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../../src/server/use-cases/auth/telegram-approval.js';
import { acceptBotRegistration } from '../../src/server/models/users.js';
import { linkedMessenger } from '../../src/server/http/auth/reauth.js';
import { createHarness } from '../auth-harness.js';
const sender = '11004';
function button(reply: CommandReply, index = 0) {
  const id = reply.buttons?.[index]?.id;
  assert.ok(id, reply.text);
  assert.ok(id.length <= 64);
  return id;
}
async function setup() {
  const q = createHarness();
  const chat = await acceptBotRegistration(q.env, sender, 'en');
  const ask = (input: string, who = sender) => accountReply(q.env, who, input);
  const event = (id: string) =>
    q.sqlite
      .prepare(
        "INSERT INTO events(user_id,id,date,time,title,points) VALUES(?,?,'2026-12-01','13:00','Walk',3)",
      )
      .run(id, id);
  const owner = () =>
    q.sqlite.prepare('SELECT user_id FROM linked_accounts WHERE provider_id=?').get(sender)
      ?.user_id;
  async function web(populated: boolean) {
    const { user, sessionCookie } = await q.registerEmailAccount(
      'new-web@example.test',
      'safe-website-password-123',
    );
    if (populated) {
      event(user.id);
    }
    const result = await q.request('/api/account/telegram', {
      method: 'POST',
      cookie: sessionCookie,
      data: {},
    });
    const { challenge } = await expectReply(result, replies.challenge);
    const offer = await inspectTelegramAuth(q.env, challenge, sender);
    return { user, challenge, offer, sessionCookie };
  }
  return { ...q, ask, event, owner, web, chat };
}
test('unlink needs a second, separate confirmation to remove an empty chat account', async ({
  onTestFinished,
}) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  const first = await q.ask('/unlink');
  assert.match(first.text, /empty/);
  const second = await q.ask(button(first));
  assert.match(second.text, /Permanently/);
  assert.equal(q.owner(), q.chat.id);
  assert.match((await q.ask(button(first))).text, /expired/);
  assert.match((await q.ask(button(second), '339')).text, /expired/);
  assert.match((await q.ask(button(second, 1))).text, /Cancelled/);
  assert.match((await q.ask(button(second))).text, /expired/);
  const ready = await q.ask(button(await q.ask('/unlink')));
  assert.match((await q.ask(button(ready))).text, /deleted/);
  assert.equal(q.owner(), undefined);
  assert.equal(q.sqlite.prepare('SELECT * FROM users').get(), undefined);
  assert.match((await q.ask('/unlink')).text, /isn’t linked/);
});
test('a calendar gaining its first event during unlink cannot be deleted', async ({
  onTestFinished,
}) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  const ready = await q.ask(button(await q.ask('/unlink')));
  q.event(q.chat.id);
  assert.match((await q.ask(button(ready))).text, /expired/);
  assert.equal(q.owner(), q.chat.id);
  assert.match((await q.ask('/unlink')).text, /verified email/);
  assert.equal(q.sqlite.prepare('SELECT title FROM events').get()?.title, 'Walk');
});
test('merge an empty bot account into the web calendar only with explicit consent', async ({
  onTestFinished,
}) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  q.sqlite
    .prepare("INSERT INTO bot_threads(id,chat_id,user_id,language) VALUES('t',?,?,'en')")
    .run(sender, q.chat.id);
  const { offer, challenge, user, sessionCookie } = await q.web(true);
  assert.equal(offer.choice, 'keepWeb');
  await assert.rejects(decideTelegramAuth(q.env, challenge, sender, 'approve'), { status: 409 });
  const ready = await q.ask('/merge');
  assert.match(ready.text, /new-web@example.test/);
  assert.equal(q.owner(), q.chat.id);
  assert.match((await q.ask(button(ready))).text, /Connected/);
  assert.equal(q.owner(), user.id);
  assert.equal(q.sqlite.prepare('SELECT id FROM users WHERE id=?').get(q.chat.id), undefined);
  assert.equal(q.sqlite.prepare('SELECT id FROM bot_threads').get(), undefined);
  assert.equal(q.sqlite.prepare('SELECT user_id FROM events').get()?.user_id, user.id);
  assert.match((await q.ask(button(ready))).text, /expired/);
  const poll = await q.request(`/api/account/telegram/status?challenge=${challenge}`, {
    cookie: sessionCookie,
  });
  assert.equal((await expectReply(poll, replies.status)).status, 'approved');
  const unlink = await q.ask('/unlink');
  assert.match((await q.ask(button(unlink))).text, /Disconnected/);
  assert.equal(q.owner(), undefined);
  assert.equal(q.sqlite.prepare('SELECT user_id FROM events').get()?.user_id, user.id);
});
test('merge keeps the populated bot calendar, while a second populated calendar blocks it', async ({
  onTestFinished,
}) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  q.event(q.chat.id);
  const { offer, user } = await q.web(false);
  assert.equal(offer.choice, 'keepBot');
  const ready = await q.ask('/merge');
  assert.match((await q.ask(button(ready))).text, /Connected/);
  assert.equal(q.owner(), q.chat.id);
  assert.equal(q.sqlite.prepare('SELECT user_id FROM account_emails').get()?.user_id, q.chat.id);
  assert.equal(q.sqlite.prepare('SELECT id FROM users WHERE id=?').get(user.id), undefined);
});
test('both calendars populated, neither one is discarded', async ({ onTestFinished }) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  q.event(q.chat.id);
  const { offer } = await q.web(true);
  assert.equal(offer.choice, 'bothFull');
  const reply = await q.ask('/merge');
  assert.match(reply.text, /delete one account/);
  assert.equal(reply.buttons, undefined);
  assert.equal(q.sqlite.prepare('SELECT * FROM events').all().length, 2);
});
test('a late event on the chat account blocks merge at commit time', async ({ onTestFinished }) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  await q.web(true);
  const ready = await q.ask('/merge');
  q.event(q.chat.id);
  assert.match((await q.ask(button(ready))).text, /expired/);
  assert.equal(q.owner(), q.chat.id);
  assert.equal(q.sqlite.prepare('SELECT * FROM events').all().length, 2);
});

test('a chat controls how much the initiating website learns and can cancel the link', async ({
  onTestFinished,
}) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  q.event(q.chat.id);
  const { challenge, sessionCookie, offer } = await q.web(true);
  assert.equal(offer.choice, 'bothFull');
  const status = async () =>
    expectReply(
      await q.request(`/api/account/telegram/status?challenge=${challenge}`, {
        cookie: sessionCookie,
      }),
      replies.status,
    );
  assert.deepEqual(await status(), { status: 'pending' });
  q.sqlite.prepare('DELETE FROM events WHERE user_id=?').run(q.chat.id);
  assert.equal((await inspectTelegramAuth(q.env, challenge, sender)).choice, 'keepWeb');
  const ready = await q.ask('/merge');
  const repeat = await q.ask('/merge');
  assert.match((await q.ask(button(ready))).text, /expired/);
  assert.match((await q.ask(button(repeat, 1))).text, /Cancelled/);
  assert.deepEqual(await status(), { status: 'denied' });
  assert.match((await q.ask(button(repeat))).text, /expired/);
  assert.equal(q.owner(), q.chat.id);
});
test('a stale preview identity cannot leave the user locked out', async ({ onTestFinished }) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  q.event(q.chat.id);
  const app = '123456789012345678';
  Object.assign(q.env, {
    DEPLOY_ENV: 'preview',
    TELEGRAM_ADMIN_USER_ID: sender,
    PREVIEW_GENERATION: '1',
    PREVIEW_ALLOWED_EMAIL_DOMAIN: 'example.test',
    DISCORD_APPLICATION_ID: app,
    DISCORD_PUBLIC_KEY: 'a'.repeat(64),
    DISCORD_BOT_TOKEN: 'test',
    DISCORD_GATEWAY: {},
    XAI_API_KEY: 'test',
    DISCORD_ADMIN_USER_ID: '987654321012345678',
  });
  const { discordSender } = await import('../../src/server/core/messenger.js');
  q.sqlite
    .prepare("INSERT INTO linked_accounts (user_id,provider,provider_id) VALUES (?,'discord',?)")
    .run(q.chat.id, await discordSender(app, '987654321012345678'));
  const choice = await q.ask('/unlink');
  assert.match(choice.text, /Disconnect/);
  const session = { auth_method: 'discord' } as const;
  assert.equal((await linkedMessenger(q.env, q.chat, session))?.channel, 'discord');
  q.env.DISCORD_ADMIN_USER_ID = '123456789098765432';
  assert.equal((await linkedMessenger(q.env, q.chat, session))?.channel, 'telegram');
  assert.match((await q.ask(button(choice))).text, /expired/);
  assert.match((await q.ask('/unlink')).text, /verified email/);
  assert.equal(q.owner(), q.chat.id);
});
test('expired, signed-out and unrelated browser approvals cannot transfer a calendar', async ({
  onTestFinished,
}) => {
  const q = await setup();
  onTestFinished(() => q.sqlite.close());
  const { user } = await q.web(true);
  const choice = await q.ask('/merge');
  await acceptBotRegistration(q.env, '2288', 'en');
  assert.match((await q.ask(button(choice), '2288')).text, /expired/);
  q.sqlite.prepare('DELETE FROM browser_sessions WHERE user_id=?').run(user.id);
  assert.match((await q.ask(button(choice))).text, /expired/);
  assert.equal(q.owner(), q.chat.id);
  const remove = await q.ask('/unlink');
  q.sqlite.prepare("UPDATE auth_requests SET pending_until=0 WHERE purpose='bot-remove'").run();
  assert.match((await q.ask(button(remove))).text, /expired/);
  assert.equal(q.owner(), q.chat.id);
});

test('WhatsApp account buttons fit the 20-character reply title limit in every language', () => {
  for (const language of SUPPORTED_LANGUAGES) {
    const copy = linkCopy(language);
    for (const key of ['merge', 'unlink', 'next', 'cancel', 'delete'] as const) {
      assert.ok(copy[key].length > 0 && copy[key].length <= 20, `${language} ${key}`);
    }
  }
});

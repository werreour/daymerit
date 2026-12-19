import assert from 'node:assert/strict';
import { test } from 'vitest';
import { hash } from '../../src/server/core/crypto.js';
import { accountQuotaKeys } from '../../src/server/core/rate-policies.js';
import { reserveD1Limits } from '../../src/server/models/rate-limits.js';
import { deleteAccount } from '../../src/server/models/users.js';
import { consumeMail } from '../../src/server/use-cases/auth/mail-queue.js';
import { ensureUser } from '../helpers/accounts.js';
import { fixture } from '../support.js';

// New storage must explicitly define the lifetime of an account's data.
const lifetime = {
  explicit: [
    'users',
    'events',
    'user_daily_summaries',
    'user_rubrics',
    'linked_accounts',
    'account_emails',
    'mail_jobs',
    'browser_sessions',
    'auth_requests',
    'email_challenges',
    'shortcut_tokens',
    'bot_turns',
    'bot_threads',
    'bot_operations',
    'oauth_grants',
    'oauth_tokens',
    'oauth_codes',
    'mcp_tokens',
  ],
  cascade: [
    'calendar_months',
    'daily_usage',
    'messenger_introductions',
    'identity_approvals',
    'expired_shortcut_keys',
    'shortcut_leases',
  ],
  scrub: ['scoring_work'],
  accountKeys: ['request_limits'],
  anonymousReplay: ['messenger_deliveries'],
  independent: [
    'oauth_clients',
    'campaign_visits',
    'daily_campaigns',
    'daily_referrers',
    'preview_release',
  ],
  localSyntheticOnly: ['local_email_preview'],
};

type Fixture = ReturnType<typeof fixture>;
test('every migrated application table has a deletion policy', ({ onTestFinished }) => {
  const { sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const tables = sqlite
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
    )
    .all();
  assert.deepEqual(
    tables.map((t) => t.name),
    Object.values(lifetime).flat().sort(),
  );
});

async function seed({ env, sqlite }: Fixture, owner: string, start: number) {
  await ensureUser(env, owner);
  const id = crypto.randomUUID();
  sqlite
    .prepare(
      "INSERT INTO account_emails(user_id,email,password_hash,salt,password_scheme,created_at,verified_at) VALUES(?,?,'test','test','pbkdf2-hmac-v1',1,1)",
    )
    .run(owner, `${owner}@example.test`);
  sqlite
    .prepare(
      "INSERT INTO mail_jobs(user_id,id,email,language,kind,generation,created_at,expires_at) VALUES(?,?,?,'en','removed','production',1,(unixepoch()+500)*1000)",
    )
    .run(owner, id, `${owner}-old@example.test`);
  sqlite.prepare('INSERT INTO shortcut_leases VALUES(?,?,0)').run(owner, id);
  sqlite
    .prepare('INSERT INTO request_limits VALUES(?,1,(unixepoch()+100)*1000)')
    .run(`shortcut-inflight:${owner}`);
  sqlite
    .prepare('UPDATE shortcut_leases SET deadline=(unixepoch()+60)*1000 WHERE user_id=?')
    .run(owner);
  const keys = accountQuotaKeys(owner);
  await reserveD1Limits(
    env,
    keys.map((key) => ({ key, limit: 10, seconds: 60 })),
    { owner },
  );
  sqlite
    .prepare(
      "INSERT INTO browser_sessions(cookie_hash,auth_method,expires_at,created_at,user_id,approved_at) VALUES(?,'email',2,1,?,1)",
    )
    .run(id, owner);
  for (const meta of [{ mergeOwner: owner }, { session: id }]) {
    sqlite
      .prepare(
        "INSERT INTO auth_requests(provider,purpose,request_hash,pending_until,expires_at,created_at,merge_owner,session_hash) VALUES('telegram','link',?,1,2,1,?,?)",
      )
      .run(crypto.randomUUID(), meta.mergeOwner ?? null, meta.session ?? null);
  }
  for (const [offset, provider] of ['telegram', 'whatsapp', 'discord'].entries()) {
    const delivery = start + offset;
    const sender = `${provider}-${owner}`;
    sqlite
      .prepare('INSERT INTO linked_accounts(provider,provider_id,user_id) VALUES(?,?,?)')
      .run(provider, sender, owner);
    sqlite
      .prepare('INSERT INTO messenger_introductions(user_id,turn_id,provider) VALUES(?,?,?)')
      .run(owner, sender, provider);
    sqlite
      .prepare(
        'INSERT INTO messenger_deliveries(id,provider,external_key,lease_until,updated_at) VALUES(?,?,?,1,1)',
      )
      .run(String(delivery), provider, crypto.randomUUID());
    sqlite
      .prepare(
        "INSERT INTO scoring_work(delivery_id,provider,generation,user_id,sender_id,payload,wake_after,created_at) VALUES(?,?,'production',?,?,?,1,1)",
      )
      .run(
        String(delivery),
        provider,
        owner,
        offset === 0 ? `lost-${owner}` : sender,
        JSON.stringify({ media: owner }),
      );
    sqlite
      .prepare("INSERT INTO bot_threads(id,chat_id,user_id,language,summary) VALUES(?,?,?,'en',?)")
      .run(sender, sender, owner, owner);
    sqlite
      .prepare(
        `INSERT INTO bot_turns(channel,id,chat_id,user_id,user_text,reply,thread_id,completed_at) VALUES(?,?,?,?,?,?,?,?)`,
      )
      .run(
        provider,
        sender,
        sender,
        owner,
        owner,
        owner,
        offset ? sender : null,
        offset ? 1 : null,
      );
    sqlite
      .prepare(
        "INSERT INTO bot_operations(id,arguments,result,turn_id,user_id,operation) VALUES(?,?,?,?,?,'add_event')",
      )
      .run(
        sender,
        JSON.stringify({ userId: owner, name: 'add_event' }),
        JSON.stringify({ owner }),
        sender,
        owner,
      );
  }
  return { id, generation: 'production' };
}

test('deletion removes each owner reference, including detached work, while preserving another account', async ({
  onTestFinished,
}) => {
  const f = fixture();
  const { sqlite, env, emails } = f;
  onTestFinished(() => sqlite.close());
  const victim = await seed(f, 'victim', 100);
  await seed(f, 'neighbor', 200);
  const snapshot = () =>
    Object.values(lifetime)
      .flat()
      .map((table) =>
        sqlite
          .prepare(`SELECT * FROM ${table}`)
          .all()
          .filter((row) => JSON.stringify(row).includes('neighbor')),
      );
  const neighbor = snapshot();
  const untouched = await hash('mail-ip:127.0.0.1');
  sqlite.prepare('INSERT INTO request_limits VALUES(?,1,(unixepoch()+60)*1000)').run(untouched);
  // A different account may have mail targeting the same address.
  sqlite
    .prepare(
      "INSERT INTO mail_jobs(id,user_id,kind,email,generation,language,created_at,expires_at) VALUES('other','neighbor','attach','victim@example.test','production','en',1,2)",
    )
    .run();
  const recipient = await deleteAccount(env, 'victim');
  assert.deepEqual(recipient, { email: 'victim@example.test', language: 'en' });
  assert.equal(await deleteAccount(env, 'victim'), undefined);
  await consumeMail(env, victim);
  assert.equal(emails.length, 0);
  assert.equal(
    sqlite.prepare("SELECT user_id FROM mail_jobs WHERE id='other'").get()?.user_id,
    'neighbor',
  );
  sqlite.exec("DELETE FROM mail_jobs WHERE id='other'");
  assert.deepEqual(snapshot(), neighbor);
  for (const table of Object.values(lifetime).flat()) {
    assert.doesNotMatch(
      JSON.stringify(sqlite.prepare(`SELECT * FROM ${table}`).all()),
      /victim/,
      table,
    );
  }
  const quotas = accountQuotaKeys('victim').map((key) => ({ key, limit: 1, seconds: 60 }));
  const late = await reserveD1Limits(env, quotas, { owner: 'victim' });
  assert.equal(late.allowed, false);
  const expected = [
    untouched,
    'shortcut-inflight:neighbor',
    ...(await Promise.all(accountQuotaKeys('neighbor').map((key) => hash(key)))),
  ];
  assert.deepEqual(
    sqlite
      .prepare('SELECT key FROM request_limits ORDER BY key')
      .all()
      .map((row) => row.key),
    expected.sort(),
  );
  assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(), []);
});

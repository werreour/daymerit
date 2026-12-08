import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import { timestamp } from '../src/server/core/clock.js';
import {
  admitTelegramDeliveryRateLimit,
  reserveD1Limits,
} from '../src/server/models/rate-limits.js';
import {
  claimDeliveryLease,
  pruneSettledDeliveries,
} from '../src/server/models/telegram-deliveries.js';
import { database } from './database.js';

describe('Telegram delivery leases and rate-limit admission', () => {
  const handles: { close(): void }[] = [];

  afterEach(() => {
    while (handles.length) {
      handles.pop()?.close();
    }
  });

  function openDb() {
    const created = database();
    handles.push(created.sqlite);
    return created;
  }

  test('expired leases cannot admit quota, renew, complete, or release deliveries', async () => {
    const { DB, sqlite } = openDb();
    const env = { DB };
    for (const attempt of [1, 3]) {
      for (const admitted of [0, 1]) {
        const updateId = attempt * 10 + admitted;
        if (attempt === 3) {
          sqlite
            .prepare(
              'INSERT INTO telegram_deliveries(update_id,attempts,lease_until,updated_at) VALUES(?,2,0,?)',
            )
            .run(updateId, timestamp());
        }
        const current = await claimDeliveryLease(DB, updateId);
        assert.ok('lease' in current);
        const now = timestamp();
        sqlite
          .prepare(
            'UPDATE telegram_deliveries SET rate_admitted=?, lease_until=? WHERE update_id=?',
          )
          .run(admitted, now, updateId);
        const result = await admitTelegramDeliveryRateLimit(env, {
          updateId,
          attempt,
          key: `expired:${updateId}`,
          limit: 12,
          seconds: 60,
          now,
          cleanup: false,
        });
        assert.deepEqual(result, { status: 'lease_lost' });
        assert.equal(sqlite.prepare('SELECT count(*) n FROM request_limits').get()?.n, 0);
        await assert.rejects(current.lease.renew(), /lease was lost/);
        assert.equal(await current.lease.complete(), false);
        assert.equal(await current.lease.isSettled(), false);
        assert.equal(await current.lease.release(true), false);
        assert.equal(
          sqlite.prepare('SELECT status FROM telegram_deliveries WHERE update_id=?').get(updateId)
            ?.status,
          'processing',
        );
      }
    }
  });

  test('released lease handles cannot resurrect or double-release', async () => {
    const { DB } = openDb();
    const released = await claimDeliveryLease(DB, 100);
    assert.ok('lease' in released);
    assert.equal(await released.lease.release(false), true);
    await assert.rejects(released.lease.renew(), /lease was lost/);
    assert.equal(await released.lease.release(true), false);
  });

  test('prunes old settled deliveries in batches using covering index while keeping active and recent rows', async () => {
    const { DB, sqlite } = openDb();
    const retentionNow = timestamp();
    const old = retentionNow - 31 * 24 * 60 * 60;
    const insert = sqlite.prepare(
      'INSERT INTO telegram_deliveries(update_id,status,lease_until,updated_at) VALUES(?,?,?,?)',
    );
    for (let index = 0; index < 105; index += 1) {
      insert.run(1000 + index, 'done', 0, old);
    }
    insert.run(2000, 'processing', 0, old);
    insert.run(2001, 'failed', 0, retentionNow);
    await pruneSettledDeliveries(DB, retentionNow);
    assert.equal(
      sqlite.prepare("SELECT count(*) n FROM telegram_deliveries WHERE status='done'").get()?.n,
      5,
    );
    assert.ok(
      sqlite.prepare('SELECT update_id FROM telegram_deliveries WHERE update_id=2000').get(),
      'Retryable work never expires',
    );
    assert.ok(
      sqlite.prepare('SELECT update_id FROM telegram_deliveries WHERE update_id=2001').get(),
      'Recent receipts retain duplicate protection',
    );
    const plan = sqlite
      .prepare(
        "EXPLAIN QUERY PLAN SELECT update_id FROM telegram_deliveries WHERE status IN ('done','failed') AND updated_at < ? LIMIT 100",
      )
      .all(old);
    assert.ok(
      plan.some((row) =>
        String(row.detail).includes('COVERING INDEX telegram_deliveries_settled_expiry'),
      ),
    );
  });

  test('attempt-3 expiry claim returns 503 if concurrently renewed and 200 if concurrently completed', async () => {
    const { DB, sqlite } = openDb();
    sqlite
      .prepare(
        "INSERT INTO telegram_deliveries(update_id,status,attempts,lease_until,updated_at) VALUES(?,'processing',3,0,0)",
      )
      .run(3001);
    let racedRenew = false;
    const renewRaceDb: D1Database = {
      ...DB,
      batch: DB.batch.bind(DB),
      exec: DB.exec.bind(DB),
      withSession: DB.withSession.bind(DB),
      dump: DB.dump.bind(DB),
      prepare(query: string) {
        if (
          !racedRenew &&
          query.toLowerCase().startsWith('update "telegram_deliveries" set "status"')
        ) {
          racedRenew = true;
          sqlite
            .prepare('UPDATE telegram_deliveries SET lease_until=? WHERE update_id=3001')
            .run(timestamp() + 180);
        }
        return DB.prepare(query);
      },
    };
    const renewRaceClaim = await claimDeliveryLease(renewRaceDb, 3001);
    assert.equal(racedRenew, true);
    assert.ok('response' in renewRaceClaim);
    assert.equal(renewRaceClaim.response.status, 503);
    assert.equal(
      sqlite.prepare('SELECT status FROM telegram_deliveries WHERE update_id=3001').get()?.status,
      'processing',
    );

    sqlite
      .prepare(
        "INSERT INTO telegram_deliveries(update_id,status,attempts,lease_until,updated_at) VALUES(?,'processing',3,0,0)",
      )
      .run(3002);
    let racedDone = false;
    const doneRaceDb: D1Database = {
      ...DB,
      batch: DB.batch.bind(DB),
      exec: DB.exec.bind(DB),
      withSession: DB.withSession.bind(DB),
      dump: DB.dump.bind(DB),
      prepare(query: string) {
        if (
          !racedDone &&
          query.toLowerCase().startsWith('update "telegram_deliveries" set "status"')
        ) {
          racedDone = true;
          sqlite.prepare("UPDATE telegram_deliveries SET status='done' WHERE update_id=3002").run();
        }
        return DB.prepare(query);
      },
    };
    const doneRaceClaim = await claimDeliveryLease(doneRaceDb, 3002);
    assert.equal(racedDone, true);
    assert.ok('response' in doneRaceClaim);
    assert.equal(doneRaceClaim.response.status, 200);
  });

  test('post-commit rate-limit cleanup failures do not turn admitted reservations or deliveries into errors', async () => {
    const { DB } = openDb();
    const cleanupFailDb: D1Database = {
      ...DB,
      batch: DB.batch.bind(DB),
      exec: DB.exec.bind(DB),
      withSession: DB.withSession.bind(DB),
      dump: DB.dump.bind(DB),
      prepare(query: string) {
        if (query.toLowerCase().includes('delete from "request_limits"')) {
          throw new Error('Simulated D1 cleanup outage');
        }
        return DB.prepare(query);
      },
    };
    const cleanupFailEnv = { DB: cleanupFailDb };
    assert.deepEqual(
      await reserveD1Limits(
        cleanupFailEnv,
        [{ key: 'cleanup-fail-direct', limit: 5, seconds: 60 }],
        {
          cleanup: true,
        },
      ),
      { allowed: true },
    );
    const admittedLease = await claimDeliveryLease(DB, 3003);
    assert.ok('lease' in admittedLease);
    assert.deepEqual(
      await admitTelegramDeliveryRateLimit(cleanupFailEnv, {
        updateId: 3003,
        attempt: 1,
        key: 'cleanup-fail-telegram',
        limit: 5,
        seconds: 60,
        cleanup: true,
      }),
      { status: 'admitted', charged: true },
    );
  });
});

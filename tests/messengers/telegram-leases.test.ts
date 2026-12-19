import { sweepExpired, EXPIRY_BATCH } from '../../src/server/models/expiry.js';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import { admitDeliveryRateLimit, reserveD1Limits } from '../../src/server/models/rate-limits.js';
import { claimDeliveryLease, receiveDelivery } from '../../src/server/models/deliveries.js';
import { database } from '../database.js';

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
        const updateId = String(attempt * 10 + admitted);
        {
          sqlite
            .prepare(
              "INSERT INTO messenger_deliveries(id,provider,external_key,attempts,lease_until,updated_at) VALUES(?,'telegram',?,?,0,?)",
            )
            .run(updateId, updateId, attempt - 1, Date.now());
        }
        const current = await claimDeliveryLease(DB, updateId);
        assert.ok('lease' in current);
        const now = Date.now();
        sqlite
          .prepare('UPDATE messenger_deliveries SET rate_admitted=?, lease_until=? WHERE id=?')
          .run(admitted, now, updateId);
        const result = await admitDeliveryRateLimit(env, {
          updateId,
          attempt,
          key: `expired:${updateId}`,
          limit: 12,
          seconds: 60,
          now,
        });
        assert.deepEqual(result, { status: 'lease_lost' });
        assert.equal(sqlite.prepare('SELECT count(*) n FROM request_limits').get()?.n, 0);
        await assert.rejects(current.lease.renew(), /lease was lost/);
        assert.equal(await current.lease.complete(), false);
        assert.equal(await current.lease.isSettled(), false);
        assert.equal(await current.lease.release(true), false);
        assert.equal(
          sqlite.prepare('SELECT status FROM messenger_deliveries WHERE id=?').get(updateId)
            ?.status,
          'processing',
        );
      }
    }
  });

  test('released lease handles cannot resurrect or double-release', async () => {
    const { DB } = openDb();
    const released = await claimDeliveryLease(
      DB,
      await receiveDelivery({ DB }, 'telegram', '0:100'),
    );
    assert.ok('lease' in released);
    assert.equal(await released.lease.release(false), true);
    await assert.rejects(released.lease.renew(), /lease was lost/);
    assert.equal(await released.lease.release(true), false);
  });

  test('prunes old settled deliveries in batches using covering index while keeping active and recent rows', async () => {
    const { DB, sqlite } = openDb();
    const retentionNow = Date.now();
    const old = retentionNow - 31 * 86_400_000;
    const insert = sqlite.prepare(
      "INSERT INTO messenger_deliveries(id,provider,external_key,status,lease_until,updated_at) VALUES(?,'telegram',?,?,?,?)",
    );
    for (let index = 0; index < EXPIRY_BATCH + 5; index += 1) {
      insert.run(String(1000 + index), String(1000 + index), 'done', 0, old);
    }
    insert.run('2000', '2000', 'processing', 0, old);
    insert.run('2001', '2001', 'failed', 0, retentionNow);
    await sweepExpired({ DB }, retentionNow, 1);
    assert.equal(
      sqlite.prepare("SELECT count(*) n FROM messenger_deliveries WHERE status='done'").get()?.n,
      5,
    );
    assert.ok(
      sqlite.prepare('SELECT rowid FROM messenger_deliveries WHERE id=2000').get(),
      'Retryable work never expires',
    );
    assert.ok(
      sqlite.prepare('SELECT rowid FROM messenger_deliveries WHERE id=2001').get(),
      'Recent receipts retain duplicate protection',
    );
    const plan = sqlite
      .prepare(
        "EXPLAIN QUERY PLAN SELECT rowid FROM messenger_deliveries WHERE status IN ('done','failed','rejected') AND updated_at < ? LIMIT 100",
      )
      .all(old);
    assert.ok(
      plan.some((row) =>
        String(row.detail).includes('COVERING INDEX messenger_deliveries_settled_expiry'),
      ),
    );
  });

  test('attempt-3 expiry claim returns 503 if concurrently renewed and 200 if concurrently completed', async () => {
    const { DB, sqlite } = openDb();
    sqlite
      .prepare(
        "INSERT INTO messenger_deliveries(id,provider,external_key,status,attempts,lease_until,updated_at) VALUES(?,'telegram',?,'processing',3,0,0)",
      )
      .run('3001', '0:3001');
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
          query.toLowerCase().startsWith('update "messenger_deliveries" set "status"')
        ) {
          racedRenew = true;
          sqlite
            .prepare('UPDATE messenger_deliveries SET lease_until=? WHERE id=3001')
            .run(Date.now() + 180_000);
        }
        return DB.prepare(query);
      },
    };
    const renewRaceClaim = await claimDeliveryLease(renewRaceDb, '3001');
    assert.equal(racedRenew, true);
    assert.ok('outcome' in renewRaceClaim);
    assert.equal(renewRaceClaim.outcome, 'busy');
    assert.equal(
      sqlite.prepare('SELECT status FROM messenger_deliveries WHERE id=3001').get()?.status,
      'processing',
    );

    sqlite
      .prepare(
        "INSERT INTO messenger_deliveries(id,provider,external_key,status,attempts,lease_until,updated_at) VALUES(?,'telegram',?,'processing',3,0,0)",
      )
      .run('3002', '0:3002');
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
          query.toLowerCase().startsWith('update "messenger_deliveries" set "status"')
        ) {
          racedDone = true;
          sqlite.prepare("UPDATE messenger_deliveries SET status='done' WHERE id=3002").run();
        }
        return DB.prepare(query);
      },
    };
    const doneRaceClaim = await claimDeliveryLease(doneRaceDb, '3002');
    assert.equal(racedDone, true);
    assert.ok('outcome' in doneRaceClaim);
    assert.equal(doneRaceClaim.outcome, 'settled');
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
    await assert.rejects(sweepExpired(cleanupFailEnv), /cleanup outage/);
    assert.deepEqual(
      await reserveD1Limits(cleanupFailEnv, [
        { key: 'cleanup-fail-direct', limit: 5, seconds: 60 },
      ]),
      { allowed: true },
    );
    const updateId = await receiveDelivery({ DB }, 'telegram', '0:3003');
    const admittedLease = await claimDeliveryLease(DB, updateId);
    assert.ok('lease' in admittedLease);
    assert.deepEqual(
      await admitDeliveryRateLimit(cleanupFailEnv, {
        updateId,
        attempt: 1,
        key: 'cleanup-fail-telegram',
        limit: 5,
        seconds: 60,
      }),
      { status: 'admitted', charged: true },
    );
  });
});

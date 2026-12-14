import { statsRange } from '../../src/shared/stats.js';
import type { Env } from '../../src/server/core/types.js';
import type { database } from '../database.js';

export function seedStats(env: Env, sqlite: ReturnType<typeof database>['sqlite']) {
  env.STATS_ACCOUNT_ID = '123';
  sqlite.exec(
    "UPDATE browser_sessions SET telegram_user_id='456' WHERE user_id='123'; INSERT INTO linked_accounts VALUES ('telegram','456','123')",
  );
  const add = sqlite.prepare(
    "INSERT INTO daily_usage (day,user_id,channel,did_read,additions,usd_ticks) VALUES(date('now',?),?,?,?,?,?)",
  );
  for (let i = 1; i <= 38; i++) {
    const id = `synthetic-${i}`;
    sqlite.prepare('INSERT INTO users (id,service) VALUES (?,?)').run(id, i > 35 ? 1 : 0);
    sqlite.prepare("INSERT INTO linked_accounts VALUES ('telegram',?,?)").run(String(7000 + i), id);
    for (let d = 0; d < 30; d++) {
      if ((i * 5 + d * 3) % 23 < 7 + ((d * 5) % 16) && (i <= 22 || d >= i - 18)) {
        const channel = ['web', 'telegram', 'shortcuts', 'mcp'][(i + d) % 4]!;
        add.run(
          `-${d} days`,
          id,
          channel,
          1,
          (i + d * 2) % 3,
          channel === 'telegram' || channel === 'shortcuts' ? i * 21000000 : 0,
        );
      }
    }
  }
  sqlite.exec(`INSERT INTO daily_campaigns VALUES(CURRENT_DATE,'insta',21,2),
  (date('now','-3 days'),'insta',99,7),(date('now','-5 days'),'telegram',73,5),
  (date('now','-12 days'),'newsletter',34,3)`);
  sqlite.exec(`INSERT INTO daily_referrers VALUES
    (CURRENT_DATE, 'Direct / unknown', 14), (CURRENT_DATE, 'instagram.com', 8),
    (date('now','-3 days'), 'google.com', 47), (date('now','-4 days'), 't.me', 28),
    (date('now','-5 days'), 'instagram.com', 61), (date('now','-12 days'), 'Direct / unknown', 84),
    (date('now','-17 days'), 'github.com', 19), (date('now','-20 days'), 'reddit.com', 6)`);
}

export function mockCloudflare(env: Env) {
  env.CF_ANALYTICS_API_TOKEN = 'synthetic';
  env.CF_ANALYTICS_ACCOUNT_ID = 'synthetic';
  env.CF_ANALYTICS_DATABASE_ID = 'synthetic';
  env.CF_ANALYTICS_WORKER = 'synthetic';
  env.analyticsFetch = async (_url, init) => {
    const query = typeof init?.body === 'string' ? init.body : '';
    const start = query.match(/(?:datetime|date)_geq:.*?(\d{4}-\d\d-\d\d)/)?.[1];
    const dates = statsRange(new Date().toISOString().slice(0, 10)).filter(
      (day) => !start || day >= start,
    );
    const factor = dates.length;
    const series = dates.map((date) => ({
      dimensions: { date },
      difference: ((Number(date.slice(-2)) * 13) % 31) - 15,
    }));
    const mean = Math.trunc(series.reduce((sum, row) => sum + row.difference, 0) / factor);
    const remainder = series.reduce((sum, row) => sum + row.difference - mean, 0);
    const daily = series.map(({ dimensions, difference }, i) => ({
      dimensions,
      delta: difference - mean - (i < Math.abs(remainder) ? Math.sign(remainder) : 0),
    }));
    const account = {
      dailyWorker: daily.map(({ dimensions, delta }) => ({
        dimensions,
        sum: { requests: 529 - 9 * delta, errors: 1 },
      })),
      dailyDb: daily.map(({ dimensions, delta }) => ({
        dimensions,
        sum: { rowsRead: 34121 + 974 * delta, rowsWritten: 736 - 18 * delta },
      })),
      worker: [{ sum: { requests: 529 * factor, errors: factor } }],
      usage: [
        {
          sum: {
            rowsRead: 34121 * factor,
            rowsWritten: 736 * factor,
            readQueries: 674 * factor,
            writeQueries: 105 * factor,
          },
        },
      ],
      storage: [{ max: { databaseSizeBytes: 15892480 } }],
    };
    return Response.json({ data: { viewer: { accounts: [account] } } });
  };
}

import { afterEach, beforeEach } from 'vitest';
import { type BotService } from '../../src/server/use-cases/bot/service.js';

import { ensureUser } from '../helpers/accounts.js';
import { BotStore } from '../../src/server/models/bot.js';
import { createDirectBotService } from '../../src/server/use-cases/bot/service.js';
import { fixture } from '../support.js';

export let env: ReturnType<typeof fixture>['env'];
export let sqlite: ReturnType<typeof fixture>['sqlite'];
beforeEach(() => {
  ({ env, sqlite } = fixture());
});
afterEach(() => sqlite.close());

export function withBeforeBatch(db: D1Database, beforeBatch: () => void): D1Database {
  let fired = false;
  return {
    prepare: (query) => db.prepare(query),
    exec: (query) => db.exec(query),
    withSession: (constraint) => db.withSession(constraint),
    dump: () => db.dump(),
    batch: async <T = unknown>(statements: D1PreparedStatement[]) => {
      if (!fired) {
        fired = true;
        beforeBatch();
      }
      return db.batch<T>(statements);
    },
  };
}

export function makeWalkArgs(title: string) {
  return {
    date: '2026-12-08',
    time: '10:00',
    title,
    context: 'Morning routine',
    description: 'Walked in the park',
    ruleId: 'walk',
    rubricVersion: 1,
    quantity: 1,
    unitPoints: null,
    scoreReason: null,
  };
}

export async function seedScoringUser(userId: string): Promise<BotService> {
  const user = await ensureUser(env, userId);
  const bot = createDirectBotService(new BotStore(env, userId), user);
  sqlite.prepare('UPDATE user_rubrics SET document=? WHERE user_id=?').run(
    JSON.stringify({
      notes: 'Walking guide',
      rules: [
        {
          id: 'walk',
          title: 'Walking',
          unit: 'walk',
          criteria: 'A walk.',
          points: 5,
        },
      ],
    }),
    userId,
  );
  return bot;
}

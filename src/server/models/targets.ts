import { eq, sql } from 'drizzle-orm';
import { fail } from '../../shared/errors.js';
import {
  DEFAULT_TARGET,
  pointTargetSchema,
  type PointTarget,
  type TargetSettings,
} from '../../shared/targets.js';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import { users, userTargets } from './orm/schema.js';

// Identity is bound by the caller's authenticated principal, never by tool arguments.
export class TargetStore {
  constructor(
    private readonly env: Pick<Env, 'DB'>,
    private readonly userId: string,
  ) {}

  async read(): Promise<TargetSettings> {
    const row = await database(this.env)
      .select()
      .from(userTargets)
      .where(eq(userTargets.user_id, this.userId))
      .get();
    return row
      ? {
          period: pointTargetSchema.shape.period.parse(row.period),
          points: row.points,
          usesDefaultTarget: false,
        }
      : { ...DEFAULT_TARGET };
  }

  private upsertQuery(target: PointTarget) {
    // Fence writes on an existing users row so a deleted or adopted account cannot receive rows or FK 500s.
    return database(this.env)
      .insert(userTargets)
      .select((qb) =>
        qb
          .select({
            user_id: users.id,
            period: sql<string>`${target.period}`.as('period'),
            points: sql<number>`${target.points}`.as('points'),
          })
          .from(users)
          .where(eq(users.id, this.userId)),
      )
      .onConflictDoUpdate({ target: userTargets.user_id, set: target });
  }

  statement(input: PointTarget): D1PreparedStatement {
    const target = pointTargetSchema.parse(input);
    return prepareSql(this.env, this.upsertQuery(target));
  }

  async save(input: PointTarget): Promise<TargetSettings> {
    const target = pointTargetSchema.parse(input);
    const result = await this.upsertQuery(target).run();
    if (result.meta.changes === 0) {
      fail('Account changed or is unavailable.', 409);
    }
    return { ...target, usesDefaultTarget: false };
  }
}

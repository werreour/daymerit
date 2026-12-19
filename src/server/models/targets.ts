import { eq } from 'drizzle-orm';
import { failCode } from '../../shared/errors.js';
import { pointTargetSchema, type PointTarget, type TargetSettings } from '../../shared/targets.js';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import { targetChanges, targetFields, targetSettings } from './orm/user-fields.js';
import { users } from './orm/schema.js';

// Identity is bound by the caller's authenticated principal, never by tool arguments.
export class TargetStore {
  constructor(
    private readonly env: Pick<Env, 'DB'>,
    private readonly userId: string,
  ) {}

  async read(): Promise<TargetSettings> {
    const row = await database(this.env)
      .select(targetFields)
      .from(users)
      .where(eq(users.id, this.userId))
      .get();
    if (!row) {
      failCode('ACCOUNT_CHANGED', 409, undefined, 'Account changed or is unavailable.');
    }
    return targetSettings(row);
  }

  private updateQuery(target: PointTarget) {
    return database(this.env)
      .update(users)
      .set(targetChanges(target))
      .where(eq(users.id, this.userId));
  }

  statement(input: PointTarget): D1PreparedStatement {
    const target = pointTargetSchema.parse(input);
    return prepareSql(this.env, this.updateQuery(target));
  }

  async save(input: PointTarget): Promise<TargetSettings> {
    const target = pointTargetSchema.parse(input);
    const result = await this.updateQuery(target).run();
    if (result.meta.changes === 0) {
      failCode('ACCOUNT_CHANGED', 409, undefined, 'Account changed or is unavailable.');
    }
    return { ...target, usesDefaultTarget: false };
  }
}

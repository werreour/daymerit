import { and, eq, exists, sql } from 'drizzle-orm';
import type { Guide, EventInput } from '../../shared/schemas.js';
import type { database } from './orm/client.js';
import { users, events, userRubrics } from './orm/schema.js';
type DB = ReturnType<typeof database>;

export function guideUpdate(db: DB, owner: string, document: Guide, version: number) {
  const live = exists(
    db
      .select({ one: sql`1` })
      .from(users)
      .where(eq(users.id, owner)),
  );
  return db
    .update(userRubrics)
    .set({
      document: JSON.stringify(document),
      version: sql`${userRubrics.version} + 1`,
      updated_at: sql`CURRENT_TIMESTAMP`,
    })
    .where(and(eq(userRubrics.user_id, owner), eq(userRubrics.version, version), live));
}

export function eventInsert(owner: string, id: string, value: EventInput, guideVersion?: number) {
  const policy =
    guideVersion === undefined
      ? sql`ON CONFLICT(user_id,id) DO NOTHING RETURNING *`
      : sql`AND EXISTS(SELECT 1 FROM user_rubrics WHERE user_id=${owner} AND version=${guideVersion})`;
  return sql`
 INSERT INTO events(id,date,time,title,points,context,description,user_id)
 SELECT ${id},${value.date},${value.time},${value.title},${value.points},${value.context},${value.description},${owner}
 FROM users WHERE id=${owner} ${policy}`;
}
function versioned(owner: string, id: string, version: number) {
  return and(eq(events.user_id, owner), eq(events.id, id), eq(events.version, version));
}
export function eventUpdate(db: DB, owner: string, id: string, version: number, value: EventInput) {
  const { date, time, title, points, context, description } = value;
  return db
    .update(events)
    .set({
      date,
      time,
      title,
      points,
      context,
      description,
      version: sql`${events.version} + 1`,
      updated_at: sql`CURRENT_TIMESTAMP`,
    })
    .where(versioned(owner, id, version));
}
export function eventDelete(db: DB, owner: string, id: string, version: number) {
  return db.delete(events).where(versioned(owner, id, version));
}

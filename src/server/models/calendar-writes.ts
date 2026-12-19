import { databaseNow } from './orm/dates.js';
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
      updated_at: databaseNow,
    })
    .where(and(eq(userRubrics.user_id, owner), eq(userRubrics.version, version), live));
}

function insertForOwner(
  db: DB,
  owner: string,
  id: string,
  value: EventInput,
  guideVersion?: number,
) {
  const currentGuide =
    guideVersion === undefined
      ? undefined
      : exists(
          db
            .select({ one: sql`1` })
            .from(userRubrics)
            .where(and(eq(userRubrics.user_id, owner), eq(userRubrics.version, guideVersion))),
        );
  const clock = sql<string>`${databaseNow}`;
  return db.insert(events).select((qb) =>
    qb
      .select({
        id: sql<string>`${id}`.as('id'),
        date: sql<string>`${value.date}`.as('date'),
        time: sql<string>`${value.time}`.as('time'),
        title: sql<string>`${value.title}`.as('title'),
        points: sql<number>`${value.points}`.as('points'),
        context: sql<string>`${value.context}`.as('context'),
        description: sql<string>`${value.description}`.as('description'),
        version: sql<number>`1`.as('version'),
        user_id: users.id,
        created_at: clock.as('created_at'),
        updated_at: clock.as('updated_at'),
      })
      .from(users)
      .where(and(eq(users.id, owner), currentGuide)),
  );
}

export function insertIfAbsent(db: DB, owner: string, id: string, value: EventInput) {
  return insertForOwner(db, owner, id, value)
    .onConflictDoNothing({ target: [events.user_id, events.id] })
    .returning();
}

export function insertWithGuide(
  db: DB,
  owner: string,
  id: string,
  value: EventInput,
  guideVersion: number,
) {
  return insertForOwner(db, owner, id, value, guideVersion);
}

function versioned(owner: string, id: string, version: number) {
  return and(eq(events.user_id, owner), eq(events.id, id), eq(events.version, version));
}
export function eventUpdate(
  db: DB,
  owner: string,
  id: string,
  version: number,
  value: EventInput,
  existing: EventInput,
) {
  const { date, time, title, points, context, description } = value;
  return db
    .update(events)
    .set({
      ...(existing.date !== date ? { date } : {}),
      ...(existing.time !== time ? { time } : {}),
      ...(existing.title !== title ? { title } : {}),
      ...(existing.points !== points ? { points } : {}),
      ...(existing.context !== context ? { context } : {}),
      ...(existing.description !== description ? { description } : {}),
      version: sql`${events.version} + 1`,
      updated_at: databaseNow,
    })
    .where(versioned(owner, id, version));
}
export function eventDelete(db: DB, owner: string, id: string, version: number) {
  return db.delete(events).where(versioned(owner, id, version));
}

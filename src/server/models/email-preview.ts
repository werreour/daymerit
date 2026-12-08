import { desc, notInArray, sql } from 'drizzle-orm';
import type { Env } from '../core/types.js';
import { database } from './orm/client.js';
import { localEmailPreview } from './orm/schema.js';

const LOCAL_PREVIEW_LIMIT = 20;

export async function saveLocalEmailPreview(
  env: Pick<Env, 'DB'>,
  record: { id: string; recipient: string; subject: string; text: string; createdAt: number },
): Promise<void> {
  const db = database(env);
  const retainedIds = db
    .select({ id: localEmailPreview.id })
    .from(localEmailPreview)
    .orderBy(desc(localEmailPreview.created_at), desc(sql`rowid`))
    .limit(LOCAL_PREVIEW_LIMIT);
  await db.batch([
    db.insert(localEmailPreview).values({
      id: record.id,
      recipient: record.recipient,
      subject: record.subject,
      text: record.text,
      created_at: record.createdAt,
    }),
    db.delete(localEmailPreview).where(notInArray(localEmailPreview.id, retainedIds)),
  ]);
}

export async function listLocalEmailPreview(env: Pick<Env, 'DB'>) {
  return database(env)
    .select({
      recipient: localEmailPreview.recipient,
      subject: localEmailPreview.subject,
      text: localEmailPreview.text,
    })
    .from(localEmailPreview)
    .orderBy(desc(localEmailPreview.created_at), desc(sql`rowid`))
    .limit(LOCAL_PREVIEW_LIMIT)
    .all();
}

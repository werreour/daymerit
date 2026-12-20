import { normalizeLanguage } from '../../src/shared/i18n/languages.js';
import type { Env, User } from '../../src/server/core/types.js';
import { database } from '../../src/server/models/orm/client.js';
import { users, userRubrics } from '../../src/server/models/orm/schema.js';
import { emptyGuide, findUser } from '../../src/server/models/users.js';

export async function ensureUser(env: Env, userId: string, language = 'en'): Promise<User> {
  const existing = await findUser(env, userId);
  if (existing) {
    return existing;
  }
  const db = database(env);
  await db.batch([
    db
      .insert(users)
      .values({ id: userId, language: normalizeLanguage(language) })
      .onConflictDoNothing({ target: users.id }),
    db
      .insert(userRubrics)
      .values({ user_id: userId, document: JSON.stringify(emptyGuide) })
      .onConflictDoNothing({ target: userRubrics.user_id }),
  ]);
  const user = await findUser(env, userId);
  if (!user) {
    throw Error('Fixture account was not created.');
  }
  return user;
}

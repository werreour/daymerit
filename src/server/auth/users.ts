import { and, eq, isNull } from 'drizzle-orm';
import { database } from '../db/client.js';
import { users, linkedAccounts, accountEmails } from '../db/schema.js';
import { emptyGuide as initialGuide } from '../db/initial-guide.js';
import type { Env, Profile, Session, User } from '../types.js';
export const languages = ['en', 'ru', 'es', 'pt', 'fr', 'de', 'it', 'uk', 'ja', 'zh'];
export const emptyGuide = initialGuide;
export const allowedUsers = (env: Env) =>
  (env.TELEGRAM_ALLOWED_USER_IDS || '').split(/[\s,]+/).filter(Boolean);
export function languageCode(value: unknown = 'en') {
  const code = (typeof value === 'string' ? value : 'en').toLowerCase().split(/[-_,;]/)[0];
  return languages.includes(code || 'en') ? code || 'en' : 'en';
}
export async function ensureUser(
  env: Env,
  userId: string,
  language: unknown = 'en',
): Promise<User> {
  const existing = await database(env).select().from(users).where(eq(users.id, userId)).get();
  if (existing) return existing;
  const owner = env.LEGACY_OWNER_ID || allowedUsers(env)[0];
  const statements = [
    env.DB.prepare('INSERT INTO users(id,language) VALUES(?,?) ON CONFLICT(id) DO NOTHING').bind(
      userId,
      languageCode(language),
    ),
    env.DB.prepare(
      'INSERT INTO user_revisions(user_id) VALUES(?) ON CONFLICT(user_id) DO NOTHING',
    ).bind(userId),
    env.DB.prepare(
      'INSERT INTO user_rubrics(user_id,document) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING',
    ).bind(userId, JSON.stringify(emptyGuide)),
  ];
  if (userId === owner)
    statements.push(
      env.DB.prepare(
        "UPDATE user_rubrics SET document=(SELECT document FROM scoring_rubric WHERE id=1),version=(SELECT version FROM scoring_rubric WHERE id=1),updated_at=(SELECT updated_at FROM scoring_rubric WHERE id=1) WHERE user_id=? AND NOT EXISTS(SELECT 1 FROM migration_state WHERE name='legacy_owner')",
      ).bind(userId),
      env.DB.prepare(
        "UPDATE events SET user_id=? WHERE user_id='legacy' AND NOT EXISTS(SELECT 1 FROM migration_state WHERE name='legacy_owner')",
      ).bind(userId),
      env.DB.prepare(
        "UPDATE bot_threads SET user_id=? WHERE user_id='legacy' AND NOT EXISTS(SELECT 1 FROM migration_state WHERE name='legacy_owner')",
      ).bind(userId),
      env.DB.prepare(
        "INSERT INTO migration_state(name,value) VALUES('legacy_owner',?) ON CONFLICT(name) DO NOTHING",
      ).bind(userId),
    );
  await env.DB.batch(statements);
  const created = await database(env).select().from(users).where(eq(users.id, userId)).get();
  if (!created) throw Error('Account could not be created.');
  return created;
}

export const sessionAccount = (session: Session | null) =>
  session?.user_id || session?.telegram_user_id;
export async function accountExists(env: Env, userId: string) {
  return !!(
    userId &&
    (await database(env).select({ id: users.id }).from(users).where(eq(users.id, userId)).get())
  );
}
export async function telegramAccount(env: Env, telegramId: string, language: unknown = 'en') {
  if (!/^[1-9]\d{0,19}$/.test(String(telegramId)))
    throw Object.assign(Error('Invalid Telegram identity.'), { status: 400 });
  const linked = await database(env)
    .select({ user_id: linkedAccounts.user_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.provider, 'telegram'), eq(linkedAccounts.provider_id, telegramId)))
    .get();
  const user = await ensureUser(env, linked?.user_id || String(telegramId), language);
  if (!linked)
    await database(env)
      .insert(linkedAccounts)
      .values({ provider: 'telegram', provider_id: telegramId, user_id: user.id })
      .onConflictDoNothing({ target: [linkedAccounts.provider, linkedAccounts.provider_id] })
      .run();
  return user;
}
export async function accountProfile(env: Env, userId: string): Promise<Profile> {
  const user = await ensureUser(env, userId);
  const email = await database(env)
    .select({ email: accountEmails.email, verified_at: accountEmails.verified_at })
    .from(accountEmails)
    .where(eq(accountEmails.user_id, userId))
    .get();
  const telegram = await database(env)
    .select({ provider_id: linkedAccounts.provider_id })
    .from(linkedAccounts)
    .where(and(eq(linkedAccounts.user_id, userId), eq(linkedAccounts.provider, 'telegram')))
    .get();
  return {
    ...user,
    email: email?.email || null,
    emailVerified: !!email?.verified_at,
    telegram: telegram ? { id: telegram.provider_id } : null,
    whatsapp: { implemented: false, linked: false },
  };
}

export async function accountVerifiedForConnections(env: Env, userId: string): Promise<boolean> {
  return !(await database(env)
    .select({ user_id: accountEmails.user_id })
    .from(accountEmails)
    .where(and(eq(accountEmails.user_id, userId), isNull(accountEmails.verified_at)))
    .get());
}

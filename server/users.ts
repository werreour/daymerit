import { emptyGuide as initialGuide } from './initial-guide.js';
import type { Env, Profile, Session, User } from './types.js';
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
  const existing = await env.DB.prepare('SELECT * FROM users WHERE id=?')
    .bind(userId)
    .first<User>();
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
  const created = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(userId).first<User>();
  if (!created) throw Error('Account could not be created.');
  return created;
}

export const sessionAccount = (session: Session | null) =>
  session?.user_id || session?.telegram_user_id;
export async function accountExists(env: Env, userId: string) {
  return !!(
    userId && (await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(userId).first())
  );
}
export async function telegramAccount(env: Env, telegramId: string, language: unknown = 'en') {
  if (!/^[1-9]\d{0,19}$/.test(String(telegramId)))
    throw Object.assign(Error('Invalid Telegram identity.'), { status: 400 });
  const linked = await env.DB.prepare(
    "SELECT user_id FROM linked_accounts WHERE provider='telegram' AND provider_id=?",
  )
    .bind(String(telegramId))
    .first<{ user_id: string }>();
  const user = await ensureUser(env, linked?.user_id || String(telegramId), language);
  if (!linked)
    await env.DB.prepare(
      "INSERT INTO linked_accounts(provider,provider_id,user_id) VALUES('telegram',?,?) ON CONFLICT(provider,provider_id) DO NOTHING",
    )
      .bind(String(telegramId), user.id)
      .run();
  return user;
}
export async function accountProfile(env: Env, userId: string): Promise<Profile> {
  const user = await ensureUser(env, userId);
  const email = await env.DB.prepare('SELECT email,verified_at FROM account_emails WHERE user_id=?')
    .bind(userId)
    .first<{ email: string; verified_at: number | null }>();
  const telegram = await env.DB.prepare(
    "SELECT provider_id FROM linked_accounts WHERE user_id=? AND provider='telegram'",
  )
    .bind(userId)
    .first<{ provider_id: string }>();
  return {
    ...user,
    email: email?.email || null,
    emailVerified: !!email?.verified_at,
    telegram: telegram ? { id: telegram.provider_id } : null,
    whatsapp: { implemented: false, linked: false },
  };
}

export async function accountVerifiedForConnections(env: Env, userId: string): Promise<boolean> {
  return !(await env.DB.prepare(
    'SELECT user_id FROM account_emails WHERE user_id=? AND verified_at IS NULL',
  )
    .bind(userId)
    .first());
}

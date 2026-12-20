import { and, eq, exists, inArray, isNotNull, or, sql } from 'drizzle-orm';
import {
  discordConfig,
  previewSignInIds,
  whatsappConfig,
  type Messenger,
} from '../core/messenger.js';
import { previewConfigured, previewDomain } from '../core/preview.js';
import type { Env } from '../core/types.js';
import { database } from './orm/client.js';
import { accountEmails, linkedAccounts as links, users } from './orm/schema.js';

type Db = ReturnType<typeof database>;
const one = { one: sql`1` };

// Reuse the same predicate at prompt time and inside the guarded write.
// Another unlink can complete while the user is confirming this one.
export async function otherLogin(env: Env, db: Db, owner: string, excluded: Messenger) {
  const discord = discordConfig(env);
  const whatsapp = whatsappConfig(env);
  const configured = [
    ...(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_BOT_USERNAME ? ['telegram'] : []),
    ...(discord ? ['discord'] : []),
    ...(whatsapp ? ['whatsapp'] : []),
  ].filter((channel) => channel !== excluded);
  const preview = env.DEPLOY_ENV === 'preview';
  if (preview && !previewConfigured(env)) {
    return sql`0`;
  }
  const allowed = preview ? await previewSignInIds(env, discord, whatsapp) : undefined;
  return or(
    exists(
      db
        .select(one)
        .from(accountEmails)
        .where(
          and(
            eq(accountEmails.user_id, owner),
            isNotNull(accountEmails.verified_at),
            preview
              ? eq(
                  sql`lower(substr(${accountEmails.email},instr(${accountEmails.email},'@')+1))`,
                  previewDomain(env),
                )
              : undefined,
          ),
        ),
    ),
    exists(
      db
        .select(one)
        .from(links)
        .where(
          and(
            eq(links.user_id, owner),
            inArray(links.provider, configured),
            allowed ? inArray(links.provider_id, allowed) : undefined,
          ),
        ),
    ),
  )!;
}

export async function hasOtherLogin(env: Env, owner: string, excluded: Messenger) {
  const db = database(env);
  const alternate = await otherLogin(env, db, owner, excluded);
  const row = await db
    .select(one)
    .from(users)
    .where(and(eq(users.id, owner), alternate))
    .get();
  return Boolean(row);
}

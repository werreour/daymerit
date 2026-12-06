import { hash } from './auth.js';
import { fail, timestamp } from './http.js';
import type { Env } from './types.js';
export async function rateLimit(
  env: Env,
  key: string,
  limit: number,
  seconds: number,
): Promise<void> {
  const now = timestamp();
  const row = await env.DB.prepare(
    'INSERT INTO request_limits(key,count,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END,reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END RETURNING count',
  )
    .bind(await hash(key), now + seconds, now, now)
    .first<{ count: number }>();
  if (!row || row.count > limit) fail('Too many requests. Try again later.', 429);
  await env.DB.prepare(
    'DELETE FROM request_limits WHERE key IN(SELECT key FROM request_limits WHERE reset_at<=? LIMIT 20)',
  )
    .bind(now)
    .run();
}

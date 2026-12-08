import { telegramAuthUrl } from '../../shared/config.js';
import { browserSession, hash, sessionStatus, sessionUserId } from './session.js';
import { fail, timestamp } from '../http.js';
import { randomSecret } from '../passwords.js';
import { rateLimit } from '../rate-limit.js';
import type { Env, RouteContext, Session } from '../types.js';
import { accountProfile, languageCode } from './users.js';
import { deliver, mailLimits, emailValue } from './email.js';
export async function accountRoute(
  request: Request,
  env: Env,
  userId: string,
  { url, json, body }: RouteContext,
) {
  const session = await browserSession(request, env);
  if (
    !session ||
    sessionStatus(session) !== 'approved' ||
    sessionUserId(session) !== userId ||
    (session.approved_at ?? 0) < timestamp() - 900
  )
    fail('Sign in again before changing linked accounts.', 401);
  if (url.pathname === '/api/account/email' && request.method === 'POST') {
    const input = await body(request),
      email = emailValue(input.email);
    await rateLimit(env, 'email-attach-user:' + userId, 5, 3600);
    if (
      await env.DB.prepare('SELECT user_id FROM account_emails WHERE user_id=?')
        .bind(userId)
        .first()
    )
      fail('An email is already linked. Sign in with that email instead.', 409);
    if (
      await env.DB.prepare('SELECT user_id FROM account_emails WHERE email=?').bind(email).first()
    ) {
      await mailLimits(request, env, email);
      return json({ status: 'check_email' }, 202);
    }
    await deliver(request, env, email, 'attach', languageCode(input.language), userId);
    return json({ status: 'check_email' }, 202);
  }
  if (url.pathname === '/api/account/telegram' && request.method === 'POST') {
    if (!env.TELEGRAM_BOT_USERNAME) fail('Telegram is not configured.', 503);
    await rateLimit(env, 'telegram-link:' + userId, 5, 600);
    const profile = await accountProfile(env, userId);
    const challenge = randomSecret(),
      now = timestamp();
    await env.DB.prepare(
      'DELETE FROM browser_sessions WHERE cookie_hash IN (SELECT cookie_hash FROM browser_sessions WHERE expires_at<=? LIMIT 100)',
    )
      .bind(now)
      .run();
    await env.DB.prepare(
      "INSERT INTO browser_sessions(cookie_hash,request_hash,pending_until,expires_at,created_at,metadata,purpose,target_user_id) VALUES(?,?,?,?,?,?,'link',?)",
    )
      .bind(
        await hash(randomSecret()),
        await hash(challenge),
        now + 600,
        now + 600,
        now,
        JSON.stringify({
          host: url.host,
          uiLanguage: profile.language,
          targetEmail: profile.email || '',
        }),
        userId,
      )
      .run();
    return json({
      challenge,
      botUrl: telegramAuthUrl(env.TELEGRAM_BOT_USERNAME, challenge),
      expiresAt: (now + 600) * 1000,
    });
  }
  if (url.pathname === '/api/account/telegram/status' && request.method === 'GET') {
    const link = await env.DB.prepare(
      "SELECT status,pending_until,user_id FROM browser_sessions WHERE request_hash=? AND purpose='link' AND (target_user_id=? OR user_id=?)",
    )
      .bind(await hash(url.searchParams.get('challenge') || ''), userId, userId)
      .first<{ status: string; pending_until: number }>();
    return json({ status: link && link.pending_until > timestamp() ? link.status : 'expired' });
  }
  if (url.pathname === '/api/account/telegram' && request.method === 'DELETE') {
    if (
      !(await env.DB.prepare(
        'SELECT user_id FROM account_emails WHERE user_id=? AND verified_at IS NOT NULL',
      )
        .bind(userId)
        .first())
    )
      fail('Verify an email before disconnecting Telegram.');
    await env.DB.prepare("DELETE FROM linked_accounts WHERE provider='telegram' AND user_id=?")
      .bind(userId)
      .run();
    return json(await accountProfile(env, userId));
  }
  fail('Route not found.', 404);
}
// A Telegram approval proves ownership of both the signed-in email account and Telegram.
export async function approveTelegramLink(
  env: Env,
  link: Session,
  telegramId: string,
  fail: RouteContext['fail'],
) {
  if (!link.target_user_id) fail('Invalid linking request.', 400);
  const targetLink = await env.DB.prepare(
    "SELECT provider_id FROM linked_accounts WHERE provider='telegram' AND user_id=?",
  )
    .bind(link.target_user_id)
    .first<{ provider_id: string }>();
  if (targetLink && targetLink.provider_id !== telegramId)
    fail('Disconnect your current Telegram account first.', 409);
  const current = await env.DB.prepare(
    "SELECT user_id FROM linked_accounts WHERE provider='telegram' AND provider_id=?",
  )
    .bind(telegramId)
    .first<{ user_id: string }>();
  let canonical = link.target_user_id;
  if (current && current.user_id !== canonical) {
    const occupied = await env.DB.prepare(
      'SELECT (SELECT COUNT(*) FROM events WHERE user_id=?) + (SELECT COUNT(*) FROM bot_turns WHERE user_id=?) + (SELECT COUNT(*) FROM mcp_tokens WHERE user_id=?) + (SELECT COUNT(*) FROM oauth_grants WHERE user_id=? AND revoked=0) AS n',
    )
      .bind(canonical, canonical, canonical, canonical)
      .first<{ n: number }>();
    const guide = await env.DB.prepare('SELECT version FROM user_rubrics WHERE user_id=?')
      .bind(canonical)
      .first<{ version: number }>();
    if (
      occupied?.n ||
      (guide?.version || 0) > 1 ||
      (await env.DB.prepare('SELECT user_id FROM account_emails WHERE user_id=?')
        .bind(current.user_id)
        .first())
    )
      fail(
        'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.',
        409,
      );
    canonical = current.user_id;
  }
  const target = link.target_user_id;
  const guard =
    "EXISTS(SELECT 1 FROM browser_sessions WHERE request_hash=? AND status='approved' AND user_id=?)";
  const safe =
    canonical === target
      ? ''
      : " AND NOT EXISTS(SELECT 1 FROM linked_accounts WHERE provider='telegram' AND user_id=target_user_id) AND NOT EXISTS(SELECT 1 FROM account_emails WHERE user_id=?) AND NOT EXISTS(SELECT 1 FROM events WHERE user_id=target_user_id) AND NOT EXISTS(SELECT 1 FROM bot_turns WHERE user_id=target_user_id) AND NOT EXISTS(SELECT 1 FROM mcp_tokens WHERE user_id=target_user_id) AND NOT EXISTS(SELECT 1 FROM oauth_grants WHERE user_id=target_user_id AND revoked=0) AND (SELECT version FROM user_rubrics WHERE user_id=target_user_id)=1";
  const statements = [
    env.DB.prepare(
      "UPDATE browser_sessions SET status='approved',approved_at=?,user_id=?,telegram_user_id=? WHERE request_hash=? AND status='pending' AND pending_until>?" +
        safe +
        " AND NOT EXISTS(SELECT 1 FROM linked_accounts WHERE provider='telegram' AND ((provider_id=? AND user_id!=?) OR (user_id=? AND provider_id!=?)))",
    ).bind(
      timestamp(),
      canonical,
      telegramId,
      link.request_hash,
      timestamp(),
      ...(canonical === target ? [] : [canonical]),
      telegramId,
      canonical,
      canonical,
      telegramId,
    ),
  ];
  if (canonical !== target) {
    statements.push(
      env.DB.prepare('UPDATE account_emails SET user_id=? WHERE user_id=? AND ' + guard).bind(
        canonical,
        target,
        link.request_hash,
        canonical,
      ),
    );
    statements.push(
      env.DB.prepare('UPDATE browser_sessions SET user_id=? WHERE user_id=? AND ' + guard).bind(
        canonical,
        target,
        link.request_hash,
        canonical,
      ),
    );
  }
  statements.push(
    env.DB.prepare(
      "INSERT INTO linked_accounts(provider,provider_id,user_id) SELECT 'telegram',?,? WHERE " +
        guard +
        ' ON CONFLICT(provider,provider_id) DO NOTHING',
    ).bind(telegramId, canonical, link.request_hash, canonical),
  );
  await env.DB.batch(statements);
  const approved = await env.DB.prepare(
    "SELECT s.user_id FROM browser_sessions s JOIN linked_accounts a ON a.provider='telegram' AND a.provider_id=? AND a.user_id=s.user_id WHERE s.request_hash=? AND s.status='approved' AND s.user_id=?",
  )
    .bind(telegramId, link.request_hash, canonical)
    .first();
  if (!approved) fail('The account changed. Start linking again.', 409);
  return canonical;
}

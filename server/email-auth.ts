import { telegramAuthUrl } from './config.js';
import { browserSession, hash, sameSecret, sessionStatus, sessionUserId } from './auth.js';
import { publicOrigin } from './config.js';
import { fail, text, timestamp } from './http.js';
import { localMail, sendAccountEmail } from './mail.js';
import { clientProof, decoySalt, passwordSalt, randomSecret, wrapClientHash } from './passwords.js';
import { rateLimit } from './rate-limit.js';
import type { EmailAccount, Env, RouteContext, Session } from './types.js';
import { accountProfile, emptyGuide, ensureUser, languageCode } from './users.js';
const lifetime = 30 * 86400;
interface Challenge {
  hash: string;
  purpose: 'register' | 'verify' | 'attach' | 'reset';
  email: string;
  user_id: string | null;
  language: string;
  expires_at: number;
  used_at: number | null;
  password_salt: string;
}
function emailValue(value: unknown): string {
  const email = text(value, 254, 'Email').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email address.');
  return email;
}
async function attempts(request: Request, env: Env, email: string) {
  await rateLimit(env, 'auth-ip:' + (request.headers.get('CF-Connecting-IP') || 'local'), 40, 900);
  await rateLimit(env, 'auth-email:' + email, 10, 900);
}
export async function signIn(
  request: Request,
  env: Env,
  userId: string,
  json: RouteContext['json'],
  method = 'email',
) {
  const cookie = randomSecret(),
    now = timestamp();
  await env.DB.prepare(
    "INSERT INTO browser_sessions(cookie_hash,request_hash,status,pending_until,expires_at,created_at,approved_at,metadata,user_id,auth_method) VALUES(?,?,'approved',?,?,?,?,?,?,?)",
  )
    .bind(
      await hash(cookie),
      await hash(randomSecret()),
      now,
      now + lifetime,
      now,
      now,
      '{}',
      userId,
      method,
    )
    .run();
  const old = await browserSession(request, env);
  if (old)
    await env.DB.prepare('DELETE FROM browser_sessions WHERE cookie_hash=?')
      .bind(old.cookie_hash)
      .run();
  return json({ status: 'approved', user: await accountProfile(env, userId) }, 200, {
    'Set-Cookie':
      'ritm_browser=' +
      cookie +
      '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=' +
      lifetime +
      (new URL(request.url).protocol === 'https:' ? '; Secure' : ''),
  });
}
async function mailLimits(request: Request, env: Env, email: string) {
  await rateLimit(env, 'mail-ip:' + (request.headers.get('CF-Connecting-IP') || 'local'), 20, 3600);
  await rateLimit(env, 'mail-minute:' + email, 1, 60);
  await rateLimit(env, 'mail-hour:' + email, 5, 3600);
}
async function deliver(
  request: Request,
  env: Env,
  email: string,
  purpose: Challenge['purpose'],
  language: string,
  userId: string | null,
) {
  await mailLimits(request, env, email);
  const token = randomSecret(),
    now = timestamp(),
    digest = await hash(token);
  await env.DB.prepare(
    'DELETE FROM email_challenges WHERE hash IN(SELECT hash FROM email_challenges WHERE expires_at<=? LIMIT 100)',
  )
    .bind(now)
    .run();
  await env.DB.prepare(
    'INSERT INTO email_challenges(hash,purpose,email,user_id,language,expires_at,created_at,password_salt) VALUES(?,?,?,?,?,?,?,?)',
  )
    .bind(
      digest,
      purpose,
      email,
      userId,
      language,
      now + (purpose === 'reset' ? 1800 : 86400),
      now,
      passwordSalt(),
    )
    .run();
  const origin = localMail(request, env)
    ? new URL(request.url).origin
    : publicOrigin(env.PUBLIC_URL);
  const link = origin + '/#email=' + token;
  try {
    await sendAccountEmail(request, env, email, language, link, purpose === 'reset');
  } catch (error) {
    await env.DB.prepare('DELETE FROM email_challenges WHERE hash=?').bind(digest).run();
    throw error;
  }
}
export async function emailAuthRoute(
  request: Request,
  env: Env,
  { url, json, body }: RouteContext,
) {
  if (url.pathname === '/api/auth/email-preview' && request.method === 'GET') {
    if (!localMail(request, env)) fail('Route not found.', 404);
    return json({
      messages: (
        await env.DB.prepare(
          'SELECT recipient,subject,text FROM local_email_preview ORDER BY created_at DESC,rowid DESC LIMIT 20',
        ).all()
      ).results,
    });
  }
  if (request.method !== 'POST') fail('Method not allowed.', 405);
  const input = await body(request);
  if (url.pathname === '/api/auth/email/inspect' || url.pathname === '/api/auth/email/complete') {
    const token = text(input.token, 100, 'Link');
    if (!/^[\w-]{43}$/.test(token)) fail('This link is invalid or has expired.', 410);
    const challenge = await env.DB.prepare(
      'SELECT * FROM email_challenges WHERE hash=? AND used_at IS NULL AND expires_at>?',
    )
      .bind(await hash(token), timestamp())
      .first<Challenge>();
    if (!challenge) fail('This link is invalid or has expired.', 410);
    const existing = await env.DB.prepare('SELECT * FROM account_emails WHERE email=?')
      .bind(challenge.email)
      .first<EmailAccount>();
    const verifyPassword =
      challenge.purpose === 'verify' && existing?.password_scheme === 'pbkdf2-hmac-v1';
    const salt = verifyPassword ? existing.salt : challenge.password_salt;
    if (!salt) fail('This link is invalid or has expired. Request a new link.', 410);
    if (url.pathname.endsWith('/inspect'))
      return json({
        purpose: challenge.purpose,
        language: challenge.language,
        salt,
        settingPassword: !verifyPassword,
      });
    await attempts(request, env, challenge.email);
    const proof = clientProof(input.clientHash),
      digest = await wrapClientHash(env, proof);
    if (
      verifyPassword &&
      (!existing ||
        existing.user_id !== challenge.user_id ||
        !sameSecret(digest, existing.password_hash))
    )
      fail('Email or password is incorrect.', 401);
    // Legacy linked accounts must prove Telegram ownership too: email-only recovery must
    // not leave an attacker who preclaimed the address attached through Telegram.
    if (
      existing?.password_scheme === 'legacy-scrypt' &&
      (await env.DB.prepare(
        "SELECT user_id FROM linked_accounts WHERE user_id=? AND provider='telegram'",
      )
        .bind(existing.user_id)
        .first())
    ) {
      const session = await browserSession(request, env);
      if (
        !session ||
        sessionStatus(session) !== 'approved' ||
        sessionUserId(session) !== existing.user_id ||
        session.auth_method !== 'telegram' ||
        (session.approved_at ?? 0) < timestamp() - 900
      )
        fail('Sign in with Telegram again before updating this legacy account.', 401);
    }
    if (challenge.purpose === 'attach') {
      const session = await browserSession(request, env);
      if (
        sessionStatus(session) !== 'approved' ||
        sessionUserId(session) !== challenge.user_id ||
        !session ||
        (session.approved_at ?? 0) < timestamp() - 900
      )
        fail('Sign in again before changing linked accounts.', 401);
    }
    const userId = challenge.user_id || 'acct_' + crypto.randomUUID(),
      now = timestamp();
    const guard =
      'EXISTS(SELECT 1 FROM email_challenges WHERE hash=? AND used_at IS NULL AND expires_at>?)';
    const statements: D1PreparedStatement[] = [];
    if (challenge.purpose === 'register') {
      statements.push(
        env.DB.prepare('INSERT INTO users(id,language) SELECT ?,? WHERE ' + guard).bind(
          userId,
          challenge.language,
          challenge.hash,
          now,
        ),
      );
      statements.push(
        env.DB.prepare('INSERT INTO user_revisions(user_id) SELECT ? WHERE ' + guard).bind(
          userId,
          challenge.hash,
          now,
        ),
      );
      statements.push(
        env.DB.prepare('INSERT INTO user_rubrics(user_id,document) SELECT ?,? WHERE ' + guard).bind(
          userId,
          JSON.stringify(emptyGuide),
          challenge.hash,
          now,
        ),
      );
    }
    if (challenge.purpose === 'register' || challenge.purpose === 'attach')
      statements.push(
        env.DB.prepare(
          "INSERT INTO account_emails(user_id,email,password_hash,salt,created_at,verified_at,password_scheme) SELECT ?,?,?,?,?,?,'pbkdf2-hmac-v1' WHERE " +
            guard,
        ).bind(userId, challenge.email, digest, salt, now, now, challenge.hash, now),
      );
    if (verifyPassword)
      statements.push(
        env.DB.prepare(
          'UPDATE account_emails SET verified_at=? WHERE user_id=? AND email=? AND ' + guard,
        ).bind(now, userId, challenge.email, challenge.hash, now),
      );
    if (challenge.purpose === 'reset' || (challenge.purpose === 'verify' && !verifyPassword)) {
      if (!existing || existing.user_id !== userId)
        fail('This link is invalid or has expired.', 410);
      statements.push(
        env.DB.prepare(
          "UPDATE account_emails SET password_hash=?,salt=?,verified_at=?,password_scheme='pbkdf2-hmac-v1' WHERE user_id=? AND " +
            guard,
        ).bind(digest, salt, now, userId, challenge.hash, now),
      );
      statements.push(
        env.DB.prepare('DELETE FROM browser_sessions WHERE user_id=? AND ' + guard).bind(
          userId,
          challenge.hash,
          now,
        ),
      );
      statements.push(
        env.DB.prepare('UPDATE oauth_grants SET revoked=1 WHERE user_id=? AND ' + guard).bind(
          userId,
          challenge.hash,
          now,
        ),
      );
      statements.push(
        env.DB.prepare('DELETE FROM mcp_tokens WHERE user_id=? AND ' + guard).bind(
          userId,
          challenge.hash,
          now,
        ),
      );
      statements.push(
        env.DB.prepare('UPDATE oauth_codes SET used=1 WHERE user_id=? AND ' + guard).bind(
          userId,
          challenge.hash,
          now,
        ),
      );
      statements.push(
        env.DB.prepare(
          'UPDATE email_challenges SET used_at=? WHERE user_id=? AND hash!=? AND used_at IS NULL AND ' +
            guard,
        ).bind(now, userId, challenge.hash, challenge.hash, now),
      );
    }
    statements.push(
      env.DB.prepare(
        'UPDATE email_challenges SET used_at=? WHERE hash=? AND used_at IS NULL AND expires_at>? RETURNING hash',
      ).bind(now, challenge.hash, now),
    );
    try {
      const results = await env.DB.batch(statements);
      if (!results.at(-1)?.results.length) fail('This link is invalid or has expired.', 410);
    } catch (error) {
      if (error instanceof Error && 'status' in error) throw error;
      if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message))
        fail('This email is already linked. Sign in instead.', 409);
      throw error;
    }
    await ensureUser(env, userId, challenge.language);
    return signIn(request, env, userId, json);
  }
  const email = emailValue(input.email),
    language = languageCode(input.language);
  const existing = await env.DB.prepare('SELECT * FROM account_emails WHERE email=?')
    .bind(email)
    .first<EmailAccount>();
  if (
    ['/api/auth/register', '/api/auth/resend', '/api/auth/forgot-password'].includes(url.pathname)
  ) {
    if (url.pathname === '/api/auth/forgot-password') {
      // Apply identical send limits to unknown addresses, without sending to them.
      if (existing) await deliver(request, env, email, 'reset', language, existing.user_id);
      else {
        await mailLimits(request, env, email);
      }
    } else if (!existing || !existing.verified_at)
      await deliver(
        request,
        env,
        email,
        existing ? 'verify' : 'register',
        language,
        existing?.user_id || null,
      );
    else {
      await mailLimits(request, env, email);
    }
    return json({ status: 'check_email' }, 202);
  }
  if (url.pathname === '/api/auth/password-init') {
    await rateLimit(
      env,
      'salt-ip:' + (request.headers.get('CF-Connecting-IP') || 'local'),
      60,
      900,
    );
    return json({
      salt:
        existing?.password_scheme === 'pbkdf2-hmac-v1'
          ? existing.salt
          : await decoySalt(env, email),
    });
  }
  if (url.pathname === '/api/auth/login') {
    await attempts(request, env, email);
    const digest = await wrapClientHash(env, clientProof(input.clientHash));
    if (
      !existing ||
      existing.password_scheme !== 'pbkdf2-hmac-v1' ||
      !sameSecret(digest, existing.password_hash)
    )
      fail('Email or password is incorrect.', 401);
    if (!existing.verified_at) return json({ status: 'verification_required' }, 403);
    return signIn(request, env, existing.user_id, json);
  }
  fail('Route not found.', 404);
}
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
    if (
      await env.DB.prepare('SELECT user_id FROM account_emails WHERE user_id=? OR email=?')
        .bind(userId, email)
        .first()
    )
      fail('An email is already linked. Sign in with that email instead.', 409);
    await deliver(request, env, email, 'attach', languageCode(input.language), userId);
    return json({ status: 'check_email' }, 202);
  }
  if (url.pathname === '/api/account/telegram' && request.method === 'POST') {
    if (!env.TELEGRAM_BOT_USERNAME) fail('Telegram is not configured.', 503);
    await rateLimit(env, 'telegram-link:' + userId, 5, 600);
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
        JSON.stringify({ host: url.host, uiLanguage: (await ensureUser(env, userId)).language }),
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

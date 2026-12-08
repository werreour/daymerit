import type { Env, Session } from '../types.js';
const now = () => Math.floor(Date.now() / 1000);
export const hash = async (value: string) => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};
export function sameSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
export function cookieValue(request: Request) {
  return (
    (request.headers.get('Cookie') ?? '')
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('ritm_browser='))
      ?.slice(13) ?? ''
  );
}
export async function browserSession(request: Request, env: Env) {
  const cookie = cookieValue(request);
  if (!/^[\w-]{43}$/.test(cookie)) return null;
  return env.DB.prepare('SELECT * FROM browser_sessions WHERE cookie_hash=? AND expires_at>?')
    .bind(await hash(cookie), now())
    .first<Session>();
}
export const sessionUserId = (session: Session | null) =>
  session?.user_id || session?.telegram_user_id;
export function sessionStatus(session: Session | null) {
  if (!session) return 'expired';
  if (session.status === 'pending' && session.pending_until <= now()) return 'expired';
  return session.status;
}

export function sessionCookie(request: Request, value: string, maxAge: number): string {
  return `ritm_browser=${value}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${maxAge}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}

import { failCode, fail } from '../../shared/errors.js';
import { text } from '../../shared/schemas.js';
import type { Env } from './types.js';
export const randomSecret = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
};
export const passwordSalt = () =>
  [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
export function clientProof(value: unknown): string {
  const proof = text(value, 64, 'Password proof');
  if (!/^[a-f0-9]{64}$/.test(proof)) {
    fail('Invalid password proof.');
  }
  return proof;
}
async function hmac(env: Env, message: string): Promise<string> {
  if (!env.PASSWORD_PEPPER || env.PASSWORD_PEPPER.length < 32) {
    failCode('EMAIL_SIGN_IN_UNAVAILABLE', 503);
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.PASSWORD_PEPPER),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return [
    ...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))),
  ]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
export const wrapClientHash = (env: Env, proof: string) => hmac(env, `wrap:${proof}`);
export const decoySalt = async (env: Env, email: string) =>
  (await hmac(env, `salt:${email}`)).slice(0, 32);

// A retry must reproduce the original message without persisting bearer secrets.
export async function mailSecret(env: Env, id: string, purpose: 'link' | 'approval' | 'change') {
  const digest = await hmac(env, `mail:${purpose}:${id}`);
  if (purpose === 'approval') {
    return digest.slice(0, 10);
  }
  return digest.slice(0, 43);
}

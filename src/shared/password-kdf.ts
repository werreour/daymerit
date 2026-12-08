// The same browser-side KDF used by Shared Memory. Passwords never leave this module.
export async function deriveClientHash(password: string, salt: string): Promise<string> {
  if (!/^[a-f0-9]{32}$/.test(salt)) {
    throw Error('Invalid password salt.');
  }
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bytes = Uint8Array.from(salt.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes, iterations: 600_000 },
    material,
    256,
  );
  return [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

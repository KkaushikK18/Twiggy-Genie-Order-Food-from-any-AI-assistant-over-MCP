import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random opaque credential with a readable prefix. */
export function newSecret(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString('base64url')}`;
}

export function digest(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
/** Short random public identifier (not a credential). */
export function shortId(prefix: string, length = 12): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % 32];
  return `${prefix}_${out}`;
}

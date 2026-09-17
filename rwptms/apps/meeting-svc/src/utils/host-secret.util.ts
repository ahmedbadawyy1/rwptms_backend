import { createHash, randomBytes } from 'crypto';

export function generateHostSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function hashHostSecret(plain: string): string {
  return createHash('sha256').update(plain, 'utf8').digest('hex');
}

export function verifyHostSecret(
  plain: string | undefined | null,
  hash: string | null | undefined,
): boolean {
  if (!plain || !hash) return false;
  const candidate = hashHostSecret(plain);
  if (candidate.length !== hash.length) return false;
  let mismatch = 0;
  for (let i = 0; i < candidate.length; i++) {
    mismatch |= candidate.charCodeAt(i) ^ hash.charCodeAt(i);
  }
  return mismatch === 0;
}

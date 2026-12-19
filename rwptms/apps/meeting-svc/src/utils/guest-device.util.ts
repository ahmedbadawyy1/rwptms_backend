import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

const TOKEN_PREFIX = 'v1';

function guestDeviceSecret(): string {
  return (
    process.env.MEETING_GUEST_DEVICE_SECRET?.trim() ||
    process.env.LIVEKIT_API_SECRET?.trim() ||
    'meet-guest-device-dev'
  );
}

export function hashGuestDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function guestDeviceBanKey(hash: string): string {
  return `guestdevice:${hash}`;
}

export function issueGuestDeviceToken(): { token: string; hash: string } {
  const nonce = randomBytes(18).toString('base64url');
  const mac = createHmac('sha256', guestDeviceSecret())
    .update(`${TOKEN_PREFIX}.${nonce}`)
    .digest('base64url');
  const token = `${TOKEN_PREFIX}.${nonce}.${mac}`;
  return { token, hash: hashGuestDeviceToken(token) };
}

export function verifyGuestDeviceToken(
  token: string | null | undefined,
): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
  const expected = createHmac('sha256', guestDeviceSecret())
    .update(`${parts[0]}.${parts[1]}`)
    .digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(parts[2]);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return hashGuestDeviceToken(token.trim());
}

export function resolveGuestDevice(
  presented?: string | null,
): { token: string; hash: string } {
  const hash = verifyGuestDeviceToken(presented);
  if (hash && presented) {
    return { token: presented.trim(), hash };
  }
  return issueGuestDeviceToken();
}

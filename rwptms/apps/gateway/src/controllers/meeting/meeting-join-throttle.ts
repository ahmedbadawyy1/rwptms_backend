function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export function meetingJoinThrottleLimit(): number {
  return positiveInt(process.env.MEETING_JOIN_THROTTLE_LIMIT, 20);
}

export function meetingJoinThrottleTtlMs(): number {
  return positiveInt(process.env.MEETING_JOIN_THROTTLE_TTL_MS, 60_000);
}

/** Per-IP join throttle. Defaults to 20 requests / minute. */
export function meetingJoinThrottle(): {
  default: { limit: number; ttl: number };
} {
  return {
    default: {
      limit: meetingJoinThrottleLimit(),
      ttl: meetingJoinThrottleTtlMs(),
    },
  };
}

/**
 * Client IP after Express `trust proxy` has resolved trusted hops.
 * Never read a raw client-supplied X-Forwarded-For value.
 */
export function meetingClientIp(req: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}): string {
  return req.ip?.trim() || 'unknown';
}

export const MEET_GUEST_DEVICE_COOKIE = 'taskio_meet_guest';

export function readGuestDeviceToken(req: {
  headers?: Record<string, string | string[] | undefined>;
  body?: { guestDeviceToken?: string };
}): string | undefined {
  const fromBody = req.body?.guestDeviceToken?.trim();
  if (fromBody) return fromBody;
  const raw = req.headers?.cookie;
  const cookie = Array.isArray(raw) ? raw.join(';') : raw;
  if (!cookie) return undefined;
  for (const part of cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === MEET_GUEST_DEVICE_COOKIE) {
      const value = rest.join('=').trim();
      return value ? decodeURIComponent(value) : undefined;
    }
  }
  return undefined;
}

export function guestDeviceCookieHeader(token: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${MEET_GUEST_DEVICE_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure}`;
}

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

export function meetingClientIp(req: {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
}): string {
  const forwarded = req.headers?.['x-forwarded-for'];
  const first =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim()
      : Array.isArray(forwarded)
        ? forwarded[0]?.split(',')[0]?.trim()
        : '';
  return first || req.ip?.trim() || 'unknown';
}

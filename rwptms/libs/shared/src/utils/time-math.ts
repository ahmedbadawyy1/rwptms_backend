/** Round decimal hours for API responses. */
export function roundHours(
  hours: number | string | null | undefined,
  decimals = 2,
): number {
  const h = Number(hours ?? 0);
  if (!Number.isFinite(h)) return 0;
  const factor = 10 ** decimals;
  return Math.round(h * factor) / factor;
}

/** Convert integer seconds to decimal hours (default 2 decimal places). */
export function secondsToHours(
  seconds: number | string | null | undefined,
  decimals = 2,
): number {
  const secs = Number(seconds ?? 0);
  if (!Number.isFinite(secs) || secs <= 0) return 0;
  return roundHours(secs / 3600, decimals);
}
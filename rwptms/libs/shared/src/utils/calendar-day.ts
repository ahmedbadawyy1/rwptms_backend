import { DateTime } from 'luxon';

/**
 * UTC instants for [start, end) of a calendar date in an IANA timezone.
 */
export function getCalendarDayUtcBounds(
  isoDate: string,
  timezone: string,
): { startUtc: Date; endExclusiveUtc: Date } {
  const zone = timezone?.trim() || 'UTC';
  const start = DateTime.fromISO(isoDate, { zone }).startOf('day');
  if (!start.isValid) {
    throw new Error(`Invalid calendar date: ${isoDate}`);
  }
  const endExclusive = start.plus({ days: 1 });
  return {
    startUtc: start.toUTC().toJSDate(),
    endExclusiveUtc: endExclusive.toUTC().toJSDate(),
  };
}

export function todayIsoDateInTimezone(timezone: string): string | null {
  const zone = timezone?.trim() || 'UTC';
  return DateTime.now().setZone(zone).toISODate();
}

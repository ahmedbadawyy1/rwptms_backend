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

/**
 * UTC instants for [start, end) of an inclusive ISO date range in `timezone`.
 *
 * Example: startDate=2026-05-01, endDate=2026-05-07 yields:
 * - startUtc = 2026-04-30T20:00:00.000Z (for Africa/Cairo)
 * - endExclusiveUtc = start of 2026-05-08 in the same timezone, in UTC
 */
export function getIsoDateRangeUtcBounds(
  startDate: string,
  endDate: string,
  timezone: string,
): { startUtc: Date; endExclusiveUtc: Date } {
  const zone = timezone?.trim() || 'UTC';
  const start = DateTime.fromISO(startDate, { zone }).startOf('day');
  const end = DateTime.fromISO(endDate, { zone }).startOf('day');
  if (!start.isValid) {
    throw new Error(`Invalid startDate: ${startDate}`);
  }
  if (!end.isValid) {
    throw new Error(`Invalid endDate: ${endDate}`);
  }
  if (end < start) {
    throw new Error(`Invalid date range: ${startDate} > ${endDate}`);
  }
  const endExclusive = end.plus({ days: 1 });
  return {
    startUtc: start.toUTC().toJSDate(),
    endExclusiveUtc: endExclusive.toUTC().toJSDate(),
  };
}

export function todayIsoDateInTimezone(timezone: string): string | null {
  const zone = timezone?.trim() || 'UTC';
  return DateTime.now().setZone(zone).toISODate();
}

/** Oldest → newest: `n` consecutive calendar days ending today in `timezone`. */
export function lastNDaysIsoDatesInTimezone(
  timezone: string,
  n: number,
): string[] {
  const zone = timezone?.trim() || 'UTC';
  const today = DateTime.now().setZone(zone);
  const days = Math.max(1, Math.min(n, 31));
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = today.minus({ days: i });
    const iso = d.toISODate();
    if (iso) out.push(iso);
  }
  return out;
}

/**
 * Maps portal report filters (`today`, `this_week`, `this_month`, `custom`) to
 * inclusive calendar dates in `timezone` (IANA). Week starts Monday.
 */
export function reportPeriodToIsoDateRange(
  period: string | undefined,
  timezone: string,
  customStart?: string,
  customEnd?: string,
): { startDate: string; endDate: string } {
  const tz = timezone?.trim() || 'UTC';
  const now = DateTime.now().setZone(tz);
  const p = (period ?? '').toLowerCase().trim();

  if (p === 'custom') {
    if (customStart?.trim() && customEnd?.trim()) {
      return { startDate: customStart.trim(), endDate: customEnd.trim() };
    }
    const d = now.toISODate();
    return { startDate: d!, endDate: d! };
  }

  if (p === 'this_week' || p === 'week') {
    const monday = now.minus({ days: now.weekday - 1 }).startOf('day');
    return {
      startDate: monday.toISODate()!,
      endDate: now.toISODate()!,
    };
  }

  if (p === 'this_month' || p === 'month') {
    return {
      startDate: now.startOf('month').toISODate()!,
      endDate: now.toISODate()!,
    };
  }

  if (p === 'today' || p === 'day' || !p) {
    const d = now.toISODate()!;
    return { startDate: d, endDate: d };
  }

  const d = now.toISODate()!;
  return { startDate: d, endDate: d };
}

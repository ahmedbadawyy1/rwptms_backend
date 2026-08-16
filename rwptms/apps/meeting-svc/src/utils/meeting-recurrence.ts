import { RpcException } from '@nestjs/microservices';

export const RECURRENCE_FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

export const RECURRENCE_WEEKDAYS = [
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
  'SU',
] as const;
export type RecurrenceWeekday = (typeof RECURRENCE_WEEKDAYS)[number];

export interface MeetingRecurrenceRule {
  frequency: RecurrenceFrequency;
  interval?: number;
  byWeekday?: RecurrenceWeekday[];
  until?: string;
  count?: number;
}

/** How far ahead to keep materialized occurrences. */
export const RECURRENCE_SPAWN_WINDOW_MS = 8 * 7 * 24 * 60 * 60 * 1000;
/** Hard cap on series length. */
export const MAX_RECURRENCE_COUNT = 52;
/** Hard cap on until date from first occurrence. */
export const MAX_RECURRENCE_HORIZON_DAYS = 90;

const WEEKDAY_TO_UTC_DAY: Record<RecurrenceWeekday, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

function toDateOnlyUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function parseUntilEnd(until: string): Date {
  // Inclusive end-of-day UTC for until date.
  return new Date(`${until}T23:59:59.999Z`);
}

export function validateRecurrenceRule(
  rule: MeetingRecurrenceRule,
  firstStartsAt: Date,
): MeetingRecurrenceRule {
  if (!RECURRENCE_FREQUENCIES.includes(rule.frequency)) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'recurrence.frequency must be daily, weekly, or monthly',
    });
  }

  const interval = rule.interval ?? 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 30) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'recurrence.interval must be an integer between 1 and 30',
    });
  }

  if (!rule.until && rule.count == null) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'recurrence requires until and/or count',
    });
  }

  let count = rule.count;
  if (count != null) {
    if (!Number.isInteger(count) || count < 2 || count > MAX_RECURRENCE_COUNT) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `recurrence.count must be between 2 and ${MAX_RECURRENCE_COUNT}`,
      });
    }
  }

  let until = rule.until;
  if (until) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'recurrence.until must be YYYY-MM-DD',
      });
    }
    const maxUntil = new Date(firstStartsAt);
    maxUntil.setUTCDate(maxUntil.getUTCDate() + MAX_RECURRENCE_HORIZON_DAYS);
    if (until > toDateOnlyUtc(maxUntil)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `recurrence.until cannot be more than ${MAX_RECURRENCE_HORIZON_DAYS} days after the first start`,
      });
    }
    if (until < toDateOnlyUtc(firstStartsAt)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'recurrence.until must be on or after the first start date',
      });
    }
  }

  let byWeekday = rule.byWeekday;
  if (byWeekday?.length) {
    if (rule.frequency !== 'weekly') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'recurrence.byWeekday is only valid for weekly frequency',
      });
    }
    const invalid = byWeekday.filter(
      (d) => !RECURRENCE_WEEKDAYS.includes(d as RecurrenceWeekday),
    );
    if (invalid.length) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Invalid byWeekday values: ${invalid.join(', ')}`,
      });
    }
    byWeekday = [...new Set(byWeekday)] as RecurrenceWeekday[];
  }

  return {
    frequency: rule.frequency,
    interval,
    ...(byWeekday?.length ? { byWeekday } : {}),
    ...(until ? { until } : {}),
    ...(count != null ? { count } : {}),
  };
}

function addMonthsUtc(d: Date, months: number): Date {
  const out = new Date(d.getTime());
  const day = out.getUTCDate();
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0),
  ).getUTCDate();
  out.setUTCDate(Math.min(day, lastDay));
  return out;
}

function weeksBetween(a: Date, b: Date): number {
  const ms = b.getTime() - a.getTime();
  return Math.floor(ms / (7 * 24 * 60 * 60 * 1000));
}

/**
 * Returns occurrence start times including the first start.
 * Stops at until/count (already validated).
 */
export function generateOccurrenceStarts(
  firstStartsAt: Date,
  rule: MeetingRecurrenceRule,
): Date[] {
  const interval = rule.interval ?? 1;
  const maxCount = rule.count ?? MAX_RECURRENCE_COUNT;
  const untilEnd = rule.until ? parseUntilEnd(rule.until) : null;
  const starts: Date[] = [new Date(firstStartsAt.getTime())];

  if (rule.frequency === 'weekly' && rule.byWeekday?.length) {
    const wanted = new Set(
      rule.byWeekday.map((d) => WEEKDAY_TO_UTC_DAY[d]),
    );
    const cursor = new Date(firstStartsAt);
    cursor.setUTCHours(0, 0, 0, 0);
    // Walk day-by-day from the day after first start.
    for (let guard = 0; guard < 400 && starts.length < maxCount; guard++) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      const candidate = new Date(firstStartsAt);
      candidate.setUTCFullYear(
        cursor.getUTCFullYear(),
        cursor.getUTCMonth(),
        cursor.getUTCDate(),
      );
      if (untilEnd && candidate > untilEnd) break;
      if (!wanted.has(candidate.getUTCDay())) continue;
      const weekDiff = weeksBetween(firstStartsAt, candidate);
      if (weekDiff < 0 || weekDiff % interval !== 0) continue;
      // Same calendar day as first is already included.
      if (candidate.getTime() === firstStartsAt.getTime()) continue;
      starts.push(candidate);
    }
    return starts;
  }

  let next = new Date(firstStartsAt.getTime());
  while (starts.length < maxCount) {
    if (rule.frequency === 'daily') {
      next = new Date(next.getTime());
      next.setUTCDate(next.getUTCDate() + interval);
    } else if (rule.frequency === 'weekly') {
      next = new Date(next.getTime());
      next.setUTCDate(next.getUTCDate() + interval * 7);
    } else {
      next = addMonthsUtc(next, interval);
    }
    if (untilEnd && next > untilEnd) break;
    starts.push(new Date(next.getTime()));
  }

  return starts;
}

/** Filter starts to those within the spawn window from `now` (always keep past-due first if it is the anchor). */
export function filterStartsWithinSpawnWindow(
  starts: Date[],
  now = new Date(),
  windowMs = RECURRENCE_SPAWN_WINDOW_MS,
): Date[] {
  const horizon = now.getTime() + windowMs;
  return starts.filter((s, i) => i === 0 || s.getTime() <= horizon);
}

/** Build iCal RRULE string (without RRULE: prefix). */
export function buildIcalRrule(rule: MeetingRecurrenceRule): string {
  const parts = [
    `FREQ=${rule.frequency.toUpperCase()}`,
    `INTERVAL=${rule.interval ?? 1}`,
  ];
  if (rule.byWeekday?.length) {
    parts.push(`BYDAY=${rule.byWeekday.join(',')}`);
  }
  if (rule.count != null) {
    parts.push(`COUNT=${rule.count}`);
  }
  if (rule.until) {
    parts.push(`UNTIL=${rule.until.replace(/-/g, '')}T235959Z`);
  }
  return parts.join(';');
}

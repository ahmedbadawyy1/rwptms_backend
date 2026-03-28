import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import {
  getCalendarDayUtcBounds,
  todayIsoDateInTimezone,
} from '@rwptms/shared';

@Injectable()
export class TimezoneService {
  /**
   * Returns today's date string (YYYY-MM-DD) in the given timezone.
   */
  todayInTz(timezone: string): string {
    const zone = timezone && timezone.trim() ? timezone.trim() : 'UTC';
    return todayIsoDateInTimezone(zone) ?? DateTime.now().toISODate()!;
  }

  /** UTC instants for [start, end) of `isoDate` in `timezone`. */
  dayBounds(isoDate: string, timezone: string) {
    return getCalendarDayUtcBounds(isoDate, timezone);
  }
}

import { Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';

@Injectable()
export class TimezoneService {
  /**
   * Returns today's date string (YYYY-MM-DD) in the given timezone.
   */
  todayInTz(timezone: string): string {
    const zone = timezone && timezone.trim() ? timezone.trim() : 'UTC';
    return (
      DateTime.now().setZone(zone).toISODate() ?? DateTime.now().toISODate()
    );
  }
}

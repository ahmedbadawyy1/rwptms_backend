import { DateTime } from 'luxon';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Applies started_at filters. Date-only YYYY-MM-DD is interpreted as full UTC calendar days
 * (inclusive). Raw ISO timestamps use >= start and <= end as provided.
 */
export function applyStartedAtDateRange(
  qb: SelectQueryBuilder<ObjectLiteral>,
  alias: string,
  startDate?: string,
  endDate?: string,
): void {
  if (startDate?.trim()) {
    const s = startDate.trim();
    const start = DATE_ONLY.test(s) ? `${s}T00:00:00.000Z` : s;
    qb.andWhere(`${alias}.started_at >= :_actRangeStart`, {
      _actRangeStart: start,
    });
  }
  if (endDate?.trim()) {
    const e = endDate.trim();
    if (DATE_ONLY.test(e)) {
      const nextDay = DateTime.fromISO(e, { zone: 'utc' })
        .plus({ days: 1 })
        .toISODate();
      if (nextDay) {
        qb.andWhere(`${alias}.started_at < :_actRangeEndExcl`, {
          _actRangeEndExcl: `${nextDay}T00:00:00.000Z`,
        });
      }
    } else {
      qb.andWhere(`${alias}.started_at <= :_actRangeEnd`, { _actRangeEnd: e });
    }
  }
}

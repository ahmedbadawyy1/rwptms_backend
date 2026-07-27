import { TimesheetService } from './timesheet.service';

describe('TimesheetService weekBoundsForDate', () => {
  const svc = Object.create(TimesheetService.prototype) as TimesheetService;

  it('returns Monday–Sunday for a Wednesday', () => {
    const b = svc.weekBoundsForDate('2026-07-22'); // Wednesday
    expect(b.periodStart).toBe('2026-07-20');
    expect(b.periodEnd).toBe('2026-07-26');
  });

  it('returns Monday–Sunday for a Sunday', () => {
    const b = svc.weekBoundsForDate('2026-07-26');
    expect(b.periodStart).toBe('2026-07-20');
    expect(b.periodEnd).toBe('2026-07-26');
  });

  it('returns Monday–Sunday for a Monday', () => {
    const b = svc.weekBoundsForDate('2026-07-20');
    expect(b.periodStart).toBe('2026-07-20');
    expect(b.periodEnd).toBe('2026-07-26');
  });
});

describe('TimesheetService roundSeconds', () => {
  const svc = Object.create(TimesheetService.prototype) as TimesheetService & {
    roundSeconds(seconds: number, roundingMinutes: number): number;
  };

  it('no-ops when rounding is 0', () => {
    expect(svc.roundSeconds(125, 0)).toBe(125);
  });

  it('rounds to nearest 15 minutes', () => {
    expect(svc.roundSeconds(7 * 60, 15)).toBe(0);
    expect(svc.roundSeconds(8 * 60, 15)).toBe(15 * 60);
    expect(svc.roundSeconds(22 * 60, 15)).toBe(15 * 60);
    expect(svc.roundSeconds(23 * 60, 15)).toBe(30 * 60);
  });
});

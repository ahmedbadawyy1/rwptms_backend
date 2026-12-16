import { WorkforcePolicyService } from './workforce-policy.service';
import { Shift } from '../entities';

describe('WorkforcePolicyService.normalizeWorkdays', () => {
  it('falls back to Sun-Thu when input is missing', () => {
    expect(WorkforcePolicyService.normalizeWorkdays(undefined)).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(WorkforcePolicyService.normalizeWorkdays(null)).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(WorkforcePolicyService.normalizeWorkdays([])).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it('clamps invalid values out of 0..6 and de-duplicates / sorts', () => {
    expect(
      WorkforcePolicyService.normalizeWorkdays([7, -1, 3, 1, 1, 5, 6, 100]),
    ).toEqual([1, 3, 5, 6]);
  });

  it('accepts a fully empty workdays-after-cleaning case as Sun-Thu', () => {
    expect(WorkforcePolicyService.normalizeWorkdays([7, 8, 9])).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it('preserves unique valid values', () => {
    expect(WorkforcePolicyService.normalizeWorkdays([0, 6])).toEqual([0, 6]);
  });
});

describe('WorkforcePolicyService.buildShiftWindow', () => {
  // We don't need any DB collaborator for buildShiftWindow, so we can
  // construct a bare instance via Object.create to avoid mocking the entire
  // constructor surface. buildShiftWindow only reads the shift argument.
  const service = Object.create(
    WorkforcePolicyService.prototype,
  ) as WorkforcePolicyService;

  const baseShift: Shift = {
    id: 'shf_1',
    organizationId: 'org_1',
    name: 'Day',
    startTime: '09:00',
    endTime: '17:00',
    timezone: 'UTC',
    expectedHours: '8',
    gracePeriodMins: 10,
    workdays: [1, 2, 3, 4, 5],
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it('returns expectedShiftSecs > 0 and isWorkday=true on a workday', () => {
    // 2026-05-04 is a Monday in UTC.
    const w = service.buildShiftWindow('2026-05-04', baseShift);
    expect(w.isWorkday).toBe(true);
    expect(w.expectedShiftSecs).toBe(8 * 3600);
    expect(w.gracePeriodMins).toBe(10);
    expect(w.workdays).toEqual([1, 2, 3, 4, 5]);
  });

  it('returns expectedShiftSecs=0 on a non-workday (Sat/Sun for Mon-Fri shift)', () => {
    // 2026-05-09 is a Saturday in UTC.
    const sat = service.buildShiftWindow('2026-05-09', baseShift);
    expect(sat.isWorkday).toBe(false);
    expect(sat.expectedShiftSecs).toBe(0);

    // 2026-05-10 is a Sunday in UTC.
    const sun = service.buildShiftWindow('2026-05-10', baseShift);
    expect(sun.isWorkday).toBe(false);
    expect(sun.expectedShiftSecs).toBe(0);
  });

  it('honors a custom workdays config (e.g. Sun-Thu)', () => {
    const sunThu = { ...baseShift, workdays: [0, 1, 2, 3, 4] };
    // Sunday (2026-05-10) is now a workday
    expect(service.buildShiftWindow('2026-05-10', sunThu).isWorkday).toBe(true);
    // Friday (2026-05-08) is now a non-workday
    expect(service.buildShiftWindow('2026-05-08', sunThu).isWorkday).toBe(
      false,
    );
  });

  it('rolls overnight shifts forward and stays consistent', () => {
    const overnight = { ...baseShift, startTime: '22:00', endTime: '06:00' };
    const w = service.buildShiftWindow('2026-05-04', overnight);
    expect(w.endUtc.getTime()).toBeGreaterThan(w.startUtc.getTime());
  });

  it('falls back to Sun-Thu when workdays column is missing on the shift', () => {
    const legacy = { ...baseShift, workdays: undefined as unknown as number[] };
    const mon = service.buildShiftWindow('2026-05-04', legacy);
    expect(mon.isWorkday).toBe(true);
    expect(mon.workdays).toEqual([0, 1, 2, 3, 4]);
  });
});

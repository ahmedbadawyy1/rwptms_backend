import {
  buildIcalRrule,
  filterStartsWithinSpawnWindow,
  generateOccurrenceStarts,
  validateRecurrenceRule,
} from './meeting-recurrence';

describe('meeting-recurrence', () => {
  const first = new Date('2026-06-01T10:00:00.000Z'); // Monday

  it('validates and requires until or count', () => {
    expect(() =>
      validateRecurrenceRule({ frequency: 'weekly' } as never, first),
    ).toThrow();
  });

  it('generates weekly byWeekday starts', () => {
    const rule = validateRecurrenceRule(
      {
        frequency: 'weekly',
        interval: 1,
        byWeekday: ['MO', 'WE', 'FR'],
        count: 6,
      },
      first,
    );
    const starts = generateOccurrenceStarts(first, rule);
    expect(starts).toHaveLength(6);
    expect(starts[0].toISOString()).toBe(first.toISOString());
    expect(starts[1].toISOString()).toBe('2026-06-03T10:00:00.000Z'); // Wed
    expect(starts[2].toISOString()).toBe('2026-06-05T10:00:00.000Z'); // Fri
  });

  it('builds RRULE and filters spawn window', () => {
    const rule = validateRecurrenceRule(
      { frequency: 'daily', interval: 1, count: 20 },
      first,
    );
    expect(buildIcalRrule(rule)).toContain('FREQ=DAILY');
    const starts = generateOccurrenceStarts(first, rule);
    const windowed = filterStartsWithinSpawnWindow(
      starts,
      first,
      7 * 24 * 60 * 60 * 1000,
    );
    expect(windowed.length).toBeLessThanOrEqual(starts.length);
    expect(windowed[0].toISOString()).toBe(first.toISOString());
  });
});

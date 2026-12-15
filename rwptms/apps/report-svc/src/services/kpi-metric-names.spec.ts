import { normalizeKpiMetricName, triggerWhenLow } from './kpi-metric-names';

describe('kpi-metric-names', () => {
  it('normalizes portal camelCase idle metric', () => {
    expect(normalizeKpiMetricName('idleHours')).toBe('idle_pct');
  });

  it('treats idle_pct as high-is-bad', () => {
    expect(triggerWhenLow('idle_pct')).toBe(false);
    expect(triggerWhenLow('productivity_pct')).toBe(true);
  });
});
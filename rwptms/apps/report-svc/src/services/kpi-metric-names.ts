import { RpcException } from '@nestjs/microservices';

const ALIASES: Record<string, string> = {
  idleHours: 'idle_pct',
  idle_hours: 'idle_pct',
  productivityPct: 'productivity_pct',
  productivity_pct: 'productivity_pct',
  idle_pct: 'idle_pct',
};

export const KNOWN_KPI_METRIC_NAMES = new Set([
  'productivity_pct',
  'policy_adjusted_productivity_score',
  'idle_pct',
  'focus_ratio_pct',
  'task_overdue_count',
  'distracting_app_pct',
  'late_checkin_count',
  'early_exit_count',
  'net_overtime_secs',
  'attendance_compliance_pct',
]);

/** Metrics where higher values are worse (use >= threshold). */
export const KPI_HIGH_IS_BAD = new Set([
  'idle_pct',
  'task_overdue_count',
  'distracting_app_pct',
  'late_checkin_count',
  'early_exit_count',
  'net_overtime_secs',
]);

export function normalizeKpiMetricName(raw: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'metricName is required',
    });
  }
  const normalized = ALIASES[trimmed] ?? trimmed;
  if (!KNOWN_KPI_METRIC_NAMES.has(normalized)) {
    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: `Unknown metric: ${trimmed}`,
    });
  }
  return normalized;
}

export function triggerWhenLow(metricName: string): boolean {
  return !KPI_HIGH_IS_BAD.has(metricName);
}

const METRIC_LABELS: Record<string, string> = {
  productivity_pct: 'Productivity %',
  policy_adjusted_productivity_score: 'Policy-adjusted productivity',
  idle_pct: 'Idle %',
  focus_ratio_pct: 'Focus ratio %',
  task_overdue_count: 'Task overdue count',
  distracting_app_pct: 'Distracting app %',
  late_checkin_count: 'Late check-in count',
  early_exit_count: 'Early exit count',
  net_overtime_secs: 'Net overtime (secs)',
  attendance_compliance_pct: 'Attendance compliance %',
  activeHours: 'Active Hours',
  active_hours: 'Active Hours',
};

export function kpiMetricLabel(metricName: string): string {
  return (
    METRIC_LABELS[metricName] ??
    metricName.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  );
}
export interface ProductivityExportRowJson {
  reportDate: string;
  userId: string;
  displayName: string;
  email: string | null;
  attendanceStatus: string | null;
  attendanceCompliancePct: number;
  attendanceExempt: boolean;
  productivityScoreValue: number | null;
  productivityScoreLabel: string;
  policyAdjustedProductivityScore: string | null;
  rawProductivityScore: string | null;
  productivityPct: string | null;
  tasksCompleted: number | null;
  tasksStarted: number | null;
  tasksOverdue: number | null;
  totalWorkSecs: number | null;
  totalWorkHours: string;
  activeSecs: number | null;
  activeHours: string;
  idleSecs: number | null;
  idleHours: string;
  focusSecs: number | null;
  focusHours: string;
  netOvertimeSecs: number | null;
  netOvertimeHours: string;
  isLate: boolean;
  isHoliday: boolean;
  isOnLeave: boolean;
  efficiencyPct: string | null;
  productiveAppPct: string | null;
  topApp: string | null;
  storyPointsCompleted: string | null;
  /** 'high' | 'medium' | 'low' for measured workdays; 'n/a' for exempt days or workdays with no telemetry. */
  scoreConfidence: 'high' | 'medium' | 'low' | 'n/a' | string | null;
  fairnessFlags: unknown;
  requiresHumanReview: boolean;
}

/** One row per user: averages and totals across the export date range (fairness rules match daily rows). */
export interface ProductivityExportUserSummaryJson {
  userId: string;
  displayName: string;
  email: string | null;
  /** Number of daily rows for this user in the export. */
  dayCount: number;
  /** Count of days classified present + late + absent (scheduled work). */
  expectedWorkdays: number;
  exemptDays: number;
  absentDays: number;
  lateDays: number;
  /** Mean of per-day Comp% (exempt days count as 100%). */
  complianceAllDaysAvgPct: number | null;
  /** Mean compliance on expected workdays only (present/late = 100, absent = 0). */
  workdayComplianceAvgPct: number | null;
  /** Mean productivity on days with a numeric score only. */
  productivityAvgPct: number | null;
  tasksCompletedSum: number;
  /** Mean active hours per calendar day in range (sum active / dayCount). */
  avgActiveHoursPerDay: number | null;
  /** Share of measured workdays (with telemetry) that had low confidence. */
  lowConfidenceWorkdayPct: number | null;
}

export interface ProductivityExportBundle {
  brand: 'taskio';
  organizationId: string;
  period: { startDate: string; endDate: string };
  generatedAtUtc: string;
  /** How the dataset was scoped (for PDF header / UI). */
  scope: {
    mode: 'organization' | 'team' | 'employee';
    teamId: string | null;
    employeeUserId: string | null;
  };
  summary: {
    totalDailyRows: number;
    uniqueEmployees: number;
    averagePolicyScorePct: number | null;
    attendanceSummary?: {
      present: number;
      late: number;
      absent: number;
      leave: number;
      holiday: number;
      offDay: number;
      /** Total daily rows in scope (workdays + exempt days). */
      totalDays: number;
      /** Days the employee was actually expected to work (excludes off / leave / holiday). */
      expectedWorkdays: number;
      /** Compliance % counting exempt days as 100% (organization-wide view). */
      complianceAvgPct: number | null;
      /** Compliance % across ONLY the expected workdays (the honest, fair number). */
      workdayComplianceAvgPct: number | null;
    };
    productivitySummary?: {
      avgScorePct: number | null;
      p10: number | null;
      p50: number | null;
      p90: number | null;
      /** Confidence ratio across rows that actually had measurable activity. */
      lowConfidenceRatePct: number | null;
      excludedExemptDays: number;
      /** Workdays with zero telemetry (no active/idle/focus seconds). */
      noTelemetryWorkdays: number;
    };
    notes: string[];
  };
  rows: ProductivityExportRowJson[];
  /** Per-user aggregates for the selected period (PDF + CSV). */
  userSummaries?: ProductivityExportUserSummaryJson[];
}

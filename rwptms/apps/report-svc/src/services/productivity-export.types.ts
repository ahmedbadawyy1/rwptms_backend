export interface ProductivityExportRowJson {
  reportDate: string;
  userId: string;
  displayName: string;
  email: string | null;
  attendanceStatus: string | null;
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
  scoreConfidence: string | null;
  fairnessFlags: unknown;
  requiresHumanReview: boolean;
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
    notes: string[];
  };
  rows: ProductivityExportRowJson[];
}

/**
 * API request/response types for frontend and Cursor.
 * Base URL: /v1. Success: IApiResponse<T>. Error: ErrorResponseDto.
 */

// --- Common ---
export interface IPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface IApiResponse<T> {
  success: true;
  data: T;
  meta?: IPaginationMeta;
  request_id?: string;
}

export interface ErrorResponseDto {
  success: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    request_id?: string;
  };
}

// --- Auth ---
export interface LoginRequest {
  email: string;
  password: string;
  device_info?: Record<string, unknown>;
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
}

export interface LoginResponseMfaRequired {
  status: 'mfa_required';
  mfa_token: string;
}

export interface RegisterRequest {
  orgName: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  timezone?: string;
}

export interface RefreshRequest {
  refresh_token: string;
}

export interface MfaVerifyRequest {
  code: string; // 6 digits
}

export interface MfaChallengeRequest {
  mfa_token: string;
  code: string; // 6 digits
}

export interface MfaSendOtpRequest {
  mfa_token: string;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ResetPasswordRequest {
  token: string;
  password: string;
}

export interface AcceptInviteRequest {
  token: string;
  password: string;
  firstName: string;
  lastName: string;
}

/** POST /v1/auth/invite/accept — success body in `data` */
export interface AcceptInviteResponse {
  valid: true;
  orgId: string;
  email: string;
  role: string;
}

// --- Users ---
export interface UpdateMeRequest {
  email?: string;
  firstName?: string;
  lastName?: string;
  timezone?: string;
  avatarUrl?: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface InviteUserRequest {
  email: string;
  role: string;
  firstName?: string;
  lastName?: string;
  avatarUrl?: string;
}

export interface UpdateUserRequest {
  firstName?: string;
  lastName?: string;
  role?: string;
  status?: string;
  timezone?: string;
  avatarUrl?: string;
}

export interface CreateTeamRequest {
  name: string;
  description?: string;
}

export interface UpdateTeamRequest {
  name?: string;
  description?: string;
}

export interface AddTeamMemberRequest {
  userId: string;
  role?: string;
}

// --- Projects (enums) ---
/** Project status (project.status). List filter uses 'active' | 'archived'. */
export enum ProjectStatus {
  Active = 'active',
  Archived = 'archived',
  Completed = 'completed',
}

/** Project list query status filter. */
export type ProjectListStatusFilter = 'active' | 'archived';

/** Role of a user in a project. */
export enum ProjectMemberRole {
  Owner = 'owner',
  Contributor = 'contributor',
  Viewer = 'viewer',
}

// --- Projects ---
export interface CreateProjectRequest {
  name: string;
  description?: string;
  startDate?: string;
  targetDate?: string;
  teamIds?: string[];
  color?: string;
  estimatedHours?: number;
}

export interface UpdateProjectRequest {
  name?: string;
  description?: string;
  startDate?: string;
  targetDate?: string;
  status?: string;
  teamIds?: string[];
  color?: string;
  estimatedHours?: number;
}

export interface CreateColumnRequest {
  name: string;
  order?: number;
}

export interface UpdateColumnRequest {
  name?: string;
  order?: number;
}

export interface ReorderColumnsRequest {
  columnIds: string[]; // ordered
}

export interface AddMemberRequest {
  userId: string;
  role?: string;
}

// --- Tasks ---
export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';

export interface CreateTaskRequest {
  projectId: string;
  columnId: string;
  title: string;
  description?: string;
  assigneeId?: string;
  priority?: TaskPriority;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string;
}

export interface UpdateTaskRequest {
  title?: string;
  description?: string;
  /** Reassign or clear assignee (send `null` to unassign). Column moves use `ReorderTaskRequest` via PATCH .../reorder, not this body. */
  assigneeId?: string | null;
  priority?: TaskPriority;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string | null;
}

export interface ChangeStatusRequest {
  status: string; // todo | in_progress | review | done | cancelled
}

export interface CreateCommentRequest {
  content: string;
}

/** POST /v1/tasks/:taskId/dependencies — backend accepts either key. */
export interface AddDependencyRequest {
  dependsOnTaskId?: string;
  dependsOnId?: string;
}

/** Body for PATCH /v1/tasks/:taskId/reorder (alias: /position). */
export interface ReorderTaskRequest {
  columnId: string;
  /** 0-based index in that column after the move. */
  position: number;
}

// --- Time ---
export interface CheckinRequest {
  /** IANA timezone for `work_sessions.date` (calendar day at check-in). */
  timezone?: string;
}

export interface StartBreakRequest {
  reason?: string;
}

export interface CorrectSessionRequest {
  sessionId: string;
  checkIn?: string;
  checkOut?: string;
}

/** GET /v1/dashboard/employee — employee home productivity card + 7-day chart. */
export interface WeeklyProductivityPoint {
  /** Calendar day in the user’s timezone (YYYY-MM-DD). Format for chart labels in the UI. */
  date: string;
  /** 0–100; active / (active + idle) from work sessions that day. */
  productivity: number;
}

export interface EmployeeDashboardSummary {
  activeSecondsToday: number;
  idleSecondsToday: number;
  /** Same basis as GET /v1/time/summary/today `productivityPct` when `timezone` matches. */
  productivityPercentToday: number;
  tasksDoneToday: number;
  /** Seven entries, oldest → newest (left → right on a chart). */
  weeklyProductivity: WeeklyProductivityPoint[];
}

// --- Agent (matches gateway DTOs) ---
export interface ActivityBatchRecord {
  appName: string;
  windowTitle?: string;
  /** Browser tab URL when the OS/agent can read it (e.g. macOS AppleScript). */
  activeTabUrl?: string;
  /** Optional hash linking this record to previous ones (agent-side integrity / chaining). */
  chainHash?: string;
  activityType: 'active' | 'idle';
  startedAt: string;
  endedAt?: string;
  durationSecs?: number;
  sequenceNumber?: number;
  signature?: string;
}

export interface ActivityBatchRequest {
  workSessionId: string;
  agentTimestamp?: string;
  records: ActivityBatchRecord[];
}

export interface HeartbeatRequest {
  currentApp: string;
  activityType: 'active' | 'idle';
  workSessionId?: string;
  orgId?: string;
  activeTabUrl?: string;
}

// --- Reports (My Reports + admin report UIs) ---
export type ReportPeriodQuery =
  | 'today'
  | 'this_week'
  | 'this_month'
  | 'custom'
  | 'day'
  | 'week'
  | 'month';

/** Query params shared by GET /reports/me, /reports/tasks/performance, export, etc. */
export interface ReportRangeQuery {
  period?: ReportPeriodQuery;
  /** Required when period=custom */
  startDate?: string;
  /** ISO date YYYY-MM-DD; required when period=custom */
  endDate?: string;
  /** IANA timezone for period boundaries (default UTC) */
  timezone?: string;
}

export interface ProductivityReportRow {
  id?: string;
  userId?: string;
  organizationId?: string;
  reportDate?: string;
  totalWorkSecs?: number;
  activeSecs?: number;
  idleSecs?: number;
  productivityPct?: string | number | null;
  tasksCompleted?: number;
  tasksStarted?: number;
  tasksOverdue?: number;
  estimatedHours?: string | number | null;
  actualHours?: string | number | null;
  [key: string]: unknown;
}

export interface AppUsageSummaryRow {
  userId?: string;
  reportDate?: string;
  appName?: string;
  appCategory?: string | null;
  totalSecs?: number;
  [key: string]: unknown;
}

export interface ReportsMeResponse {
  productivityReports: ProductivityReportRow[];
  appUsageSummaries: AppUsageSummaryRow[];
}

export interface TaskPerformanceTask {
  id: string;
  title: string;
  status: string;
  projectId: string;
  columnId: string;
}

/** GET /v1/reports/tasks/performance — array body in `data` */
export interface TaskPerformanceRow {
  task: TaskPerformanceTask;
  /** null when no estimate; else min(100, round(actual/estimate*100)) */
  efficiencyPct: number | null;
}

export interface ReportExportQueuedResponse {
  exportId?: string;
  status?: string;
}

/** GET /v1/reports/export-data — Taskio productivity table + exports (see docs/FRONTEND_REPORTS_PAGE.md) */
export interface TaskioProductivityExportRow {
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

export interface TaskioProductivityExportData {
  brand: 'taskio';
  organizationId: string;
  period: { startDate: string; endDate: string };
  generatedAtUtc: string;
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
  rows: TaskioProductivityExportRow[];
}

// --- Admin / monitoring policy (screenshots) ---
/** GET /v1/admin/policy, GET /v1/monitoring/policy/me */
export interface MonitoringPolicy {
  id: string;
  organizationId: string;
  screenshotsEnabled: boolean;
  screenshotIntervalMins: number;
  screenshotRetentionDays: number;
  idleThresholdMins: number;
  trackWindowTitles: boolean;
  employeesCanViewOwn: boolean;
  policyVersion: number;
  policyAcknowledgedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** PATCH /v1/admin/policy — body fields are optional */
export interface UpdatePolicyRequest {
  screenshotsEnabled?: boolean;
  intervalMins?: number; // 1-60
  retentionDays?: number; // 7-365
  idleThresholdMins?: number; // 1-30
  trackWindowTitles?: boolean;
  employeesCanViewOwn?: boolean;
}

// --- Voice / screen sharing (see docs/api/29-screen-sharing-implementation.md) ---
/** Socket.IO payload for voice:screen_share_started / stopped */
export interface VoiceScreenShareEvent {
  userId: string;
  roomId: string;
}

// --- Communication / chat (see docs/api/26-communication-frontend-integration.md §4.1–4.2) ---
export interface ChatMessageAttachment {
  id: string;
  messageId: string;
  fileName: string;
  fileSize: number | null;
  fileType: string | null;
  /** Internal path; use download endpoint for clients */
  storagePath: string | null;
  thumbnail: string | null;
  createdAt: string;
}

/** Message row from comm-svc; list endpoints wrap in IApiResponse.data */
export interface ChatMessage {
  id: string;
  channelId: string;
  userId: string;
  organizationId: string;
  content: string | null;
  contentType: 'text' | 'system' | 'file';
  /** null = root message in channel feed; set for replies */
  parentId: string | null;
  isEdited: boolean;
  isDeleted: boolean;
  /** emoji -> user ids who reacted */
  reactions: Record<string, string[]>;
  mentions: string[] | null;
  isPinned: boolean;
  createdAt: string;
  editedAt: string | null;
  /** Present on list/replies/send/upload responses when the message has files */
  attachments?: ChatMessageAttachment[];
}

/** POST /v1/channels/:channelId/messages */
export interface SendChannelMessageRequest {
  content?: string;
  /** Top-level message id in this channel (reply only). Must not be another reply’s id. */
  parentId?: string;
  mentions?: string[];
}

/** POST /v1/messages/:messageId/reactions */
export interface ToggleMessageReactionRequest {
  emoji: string;
}

/** data for POST /v1/messages/:id/reactions */
export interface MessageReactionsResponse {
  reactions: Record<string, string[]>;
}

/** data for GET /v1/channels/:id/messages */
export interface ChannelMessagesPage {
  messages: ChatMessage[];
  nextCursor: string | null;
}

/** data for GET /v1/messages/:parentMessageId/replies */
export type MessageThreadRepliesResponse = ChatMessage[];

// --- Super Admin ---
export interface UpdateOrgPlanRequest {
  plan?: string;
  maxUsers?: number;
}

export interface PublishAgentVersionRequest {
  version: string;
  releaseNotes?: string;
}

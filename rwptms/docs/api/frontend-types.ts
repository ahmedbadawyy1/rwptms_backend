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
  firstName?: string;
  lastName?: string;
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
  columnId?: string;
  assigneeId?: string;
  priority?: TaskPriority;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
}

export interface ChangeStatusRequest {
  status: string; // todo | in_progress | review | done | cancelled
}

export interface CreateCommentRequest {
  content: string;
}

export interface AddDependencyRequest {
  dependsOnTaskId: string;
}

export interface ReorderTaskRequest {
  columnId: string;
  order: number;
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

// --- Agent (matches gateway DTOs) ---
export interface ActivityBatchRecord {
  appName: string;
  windowTitle?: string;
  /** Browser tab URL when the OS/agent can read it (e.g. macOS AppleScript). */
  activeTabUrl?: string;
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

// --- Admin ---
export interface UpdatePolicyRequest {
  screenshotsEnabled?: boolean;
  intervalMins?: number;      // 1-60
  retentionDays?: number;     // 7-365
  idleThresholdMins?: number; // 1-30
  trackWindowTitles?: boolean;
  employeesCanViewOwn?: boolean;
}

// --- Super Admin ---
export interface UpdateOrgPlanRequest {
  plan?: string;
  maxUsers?: number;
}

export interface PublishAgentVersionRequest {
  version: string;
  releaseNotes?: string;
}

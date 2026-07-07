# Frontend API & Models — Current Status

**Portal:** Customer workspace SPA (`rwptms-portal`)  
**Audience:** Backend, frontend, and integrators  
**Date:** July 2026  
**Status:** Implemented locally (SaaS migration in progress, not fully deployed)

This document lists **every API module** the frontend calls, the **TypeScript models** it uses, and the **current implementation status**.

---

## 1. Overview

| Item | Value |
|------|-------|
| API base | `https://api.taskio.digital/v1` (env: `VITE_API_BASE_URL`) |
| Dev proxy | `http://{slug}.localhost:5173/v1` → backend |
| Auth header | `Authorization: Bearer {access_token}` |
| Tenant header | `X-Tenant-Slug: {slug}` (when on subdomain) |
| Response envelope | `{ success: true, data: T, meta?, request_id? }` |
| Error envelope | `{ success: false, error: { code, message, request_id?, ... } }` |
| HTTP client | `src/lib/axios.ts` (auto refresh, billing error parsing) |
| Types location | `src/types/` + feature-local types |

**Roles (customer plane only):** `employee` | `manager` | `org_admin`  
**Removed:** `super_admin`, `/v1/super-admin/*`, `src/api/superAdmin.ts`

---

## 2. Type / model files

| File | Purpose |
|------|---------|
| `src/types/index.ts` | Core entities: User, Organization, Project, Task, Team, WorkSession, Reports, Notifications, Webhooks, Audit, KPI |
| `src/types/auth.ts` | Login, multi-org, MFA, session payloads |
| `src/types/billing.ts` | Plans, subscription, entitlements, checkout, seat usage |
| `src/types/hrProductivity.ts` | HR: shifts, leave, disputes, compliance, targets, exports |
| `src/types/communication.ts` | Channels, messages, voice rooms, DMs |
| `src/features/notion/types.ts` | Notion pages, blocks, collaborators, share links |
| `src/features/meetings/types.ts` | Meetings, participants, join tokens |

### 2.1 Common envelope types

```typescript
interface IApiResponse<T> {
  success: true;
  data: T;
  meta?: IPaginationMeta;  // page, limit, total, hasNext, hasPrev
  request_id?: string;
}

interface ErrorResponseDto {
  success: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    request_id?: string;
    feature?: string;      // billing: FEATURE_NOT_AVAILABLE
    upgradeUrl?: string;
  };
}
```

### 2.2 Core entity models (summary)

| Model | Key fields | Used by |
|-------|------------|---------|
| `User` | id, email, role, orgId, orgSlug, orgPlan, entitlements, subscriptionStatus | Auth, users, everywhere |
| `Organization` | id, name, slug, plan, timezone, workDays | Org settings |
| `Team` | id, name, managerId, memberCount? | Teams, reports |
| `Project` | id, name, status, stats, memberCount | Projects, kanban |
| `Task` | id, projectId, status, priority, assignees, columnId | Tasks, kanban |
| `WorkSession` | id, status, checkInAt, breaks | Time tracking |
| `TaskSession` | taskId, startedAt, pausedAt | Task timer |
| `Screenshot` | id, capturedAt, signedUrl | Monitoring |
| `ActivityLog` | userId, appName, duration, category | Activity monitor |
| `Notification` | id, type, status, payload | Notification bell |
| `Webhook` | id, url, events, isActive | Admin webhooks |
| `AuditLog` | userId, action, resourceType, timestamp | Audit page |
| `BillingPlan` | slug, pricing[], features[], offers[] | Pricing |
| `OrgEntitlements` | planSlug, status, seatsUsed, seatsPurchased | Billing settings |
| `OrgMembership` | orgId, orgName, slug, role, workspaceUrl | Multi-org login |
| `CommChannel` | id, type, name, unreadCount | Communication |
| `CommMessage` | id, channelId, content, reactions | Chat |
| `VoiceRoom` | id, channelId, participants | Voice calls |
| `HrWorkSession` | check-in/out, workMode, location | HR attendance |
| `LeaveRequest` | type, status, startDate, endDate | Leave management |
| `AttendanceDispute` | status, reason, sessionId | Disputes |
| `ComplianceReport` | dailyRows, summary | Compliance center |
| `Meeting` | id, title, startTime, joinToken | Video meetings |
| `NotionPageDetail` | id, title, blocks, collaborators | Workspace wiki |

Full field definitions: see `src/types/index.ts` and domain type files.

---

## 3. API modules map

| Module file | Base path prefix | Status |
|-------------|------------------|--------|
| `auth.ts` | `/auth/*` | ✅ Done (+ SaaS multi-org, invite tokens) |
| `billing.ts` | `/billing/*` | ✅ Done (SaaS) |
| `users.ts` | `/users/*` | ✅ Done |
| `organizations.ts` | `/organizations/*` | ✅ Done |
| `teams.ts` | `/teams/*` | ✅ Done |
| `projects.ts` | `/projects/*` | ✅ Done |
| `tasks.ts` | `/tasks/*` | ✅ Done |
| `workSessions.ts` | `/time/*` | ✅ Done |
| `hrProductivity.ts` | `/time/*`, `/reports/*` | ✅ Done |
| `activity.ts` | `/activity/*` | ✅ Done |
| `screenshots.ts` | `/screenshots/*` | ✅ Done |
| `monitoringPolicy.ts` | `/admin/policy/*` | ✅ Done |
| `reports.ts` | `/reports/*` | ✅ Done |
| `dashboard.ts` | `/reports/*` (live dashboard) | ✅ Done |
| `kpi.ts` | `/reports/thresholds`, `/reports/alerts` | ✅ Done |
| `communication.ts` | `/channels/*`, `/voice/*`, `/messages/*` | ✅ Done |
| `notifications.ts` | `/notifications/*` | ✅ Done |
| `webhooks.ts` | `/notifications/webhooks/*` | ✅ Done |
| `audit.ts` | `/admin/audit-logs` | ✅ Done |
| `appClassifications.ts` | `/app-classifications/*` | ✅ Done |
| `agentInstallations.ts` | `/admin/agents/*` | ✅ Done |
| `features/notion/api/notionApi.ts` | `/notion/*`, `/public/notion/*` | ✅ Done |
| `features/meetings/api/meetingsApi.ts` | `/meetings/*`, `/public/meetings/*` | ✅ Done |
| ~~`superAdmin.ts`~~ | ~~`/super-admin/*`~~ | ❌ Removed |

---

## 4. Auth & identity (`src/api/auth.ts`)

**Models:** `LoginRequest`, `LoginResult`, `AuthSessionPayload`, `OrgMembership`, `User`, `AcceptInviteRequest`, `AcceptInviteResponse`

| Method | Endpoint | Auth | Handler / page |
|--------|----------|------|------------------|
| POST | `/auth/login` | No | LoginPage, SignupPage |
| POST | `/auth/login/select-org` | No | OrgSelectPage |
| POST | `/auth/switch-org` | Yes | OrgSwitcher |
| GET | `/auth/memberships` | Yes | OrgSwitcher |
| POST | `/auth/register` | No | SignupPage |
| POST | `/auth/refresh` | No | Token refresh, billing success |
| POST | `/auth/logout` | Yes | Logout |
| GET | `/auth/me` | Yes | Profile, auth rehydrate |
| PATCH | `/auth/me` | Yes | ProfileSettingsPage |
| POST | `/auth/me/avatar` | Yes | Avatar upload |
| DELETE | `/auth/me/avatar` | Yes | Avatar remove |
| GET | `/auth/me/avatar` | Yes | Avatar blob |
| POST | `/auth/change-password` | Yes | Settings |
| POST | `/auth/forgot-password` | No | ForgotPasswordPage |
| POST | `/auth/reset-password` | No | ResetPasswordPage |
| POST | `/auth/invite/accept` | No | InviteAcceptPage — **returns tokens** |
| GET | `/auth/invite/validate` | No | Invite validation |
| POST | `/auth/mfa/setup` | Yes | MFA setup |
| POST | `/auth/mfa/verify` | Yes | MFA verify |
| DELETE | `/auth/mfa` | Yes | MFA disable |
| POST | `/auth/mfa/send-otp` | No | MFA challenge |
| POST | `/auth/mfa/challenge` | No | MfaChallengePage |
| GET | `/auth/sessions` | Yes | Session management |
| POST | `/auth/sessions/revoke-others` | Yes | Session management |

**Login outcomes handled:**

| Response | Frontend action |
|----------|-----------------|
| Tokens + workspaceUrl | Store JWT → redirect |
| `org_selection_required` | Org picker |
| `mfa_required` | MFA page |
| `NO_ORG_ACCESS` | Error message |

**JWT claims consumed:** `aud`, `org`, `role`, `orgPlan`, `subscriptionStatus`, `entitlements[]`, `trialEndsAt`

---

## 5. Billing (`src/api/billing.ts`)

**Models:** `BillingPlan`, `CheckoutRequest`, `OrgEntitlements`, `SeatUsage`, `CouponValidationResult`

| Method | Endpoint | Auth | Page / component |
|--------|----------|------|------------------|
| GET | `/billing/plans` | No | PricingPage |
| POST | `/billing/offers/validate` | No | BillingSettingsPage |
| POST | `/billing/checkout` | Yes | BillingSettingsPage |
| POST | `/billing/portal` | Yes | Stripe customer portal |
| GET | `/billing/subscription` | Yes | BillingSettingsPage |
| GET | `/billing/usage` | Yes | UserManagementPage, SeatUsageBar |

**Billing error codes handled:** `FEATURE_NOT_AVAILABLE`, `SUBSCRIPTION_INACTIVE`, `TENANT_SUSPENDED`, `SEAT_LIMIT_REACHED`

---

## 6. Users & organization

### Users (`src/api/users.ts`)

**Models:** `User`, `InviteUserRequest`, `UpdateUserRequest`, `ListUsersParams`

| Method | Endpoint | Page |
|--------|----------|------|
| GET | `/users` | UserManagementPage |
| GET | `/users/org-peers` | DM picker, collaborator search |
| GET | `/users/:id` | AdminUserDetailPage |
| PATCH | `/users/:id` | User edit |
| POST | `/users/invite` | Invite modal |
| POST | `/users/invite-bulk` | Bulk invite |
| POST | `/users/:id/invite-resend` | Resend invite |
| DELETE | `/users/:id/pending-invite` | Cancel invite |
| POST | `/users/:id/avatar` | Avatar upload |
| GET | `/users/:id/activity-summary` | User detail |

### Organization (`src/api/organizations.ts`)

**Models:** `Organization`, `UpdateOrganizationRequest`

| Method | Endpoint | Page |
|--------|----------|------|
| GET | `/organizations/me` | OrgSettingsPage |
| PATCH | `/organizations/me` | OrgSettingsPage |

---

## 7. Teams & projects

### Teams (`src/api/teams.ts`)

**Models:** `Team`, `TeamMember`, `CreateTeamRequest`, `UpdateTeamRequest`

| Method | Endpoint |
|--------|----------|
| GET | `/teams` |
| GET | `/teams/:id` |
| POST | `/teams` |
| PATCH | `/teams/:id` |
| DELETE | `/teams/:id` |
| POST | `/teams/:id/members` |
| DELETE | `/teams/:id/members/:userId` |

### Projects (`src/api/projects.ts`)

**Models:** `Project`, `ProjectStats`, `KanbanColumn`, `ProjectSprint`, `ProjectEpic`, `ProjectVersion`, `ProjectMember`

| Method | Endpoint |
|--------|----------|
| GET | `/projects` |
| POST | `/projects` |
| GET | `/projects/:id` |
| PATCH | `/projects/:id` |
| POST | `/projects/:id/archive` |
| POST | `/projects/:id/unarchive` |
| GET | `/projects/:id/stats` |
| PATCH | `/projects/:id/ownership` |
| GET | `/projects/:id/board` |
| PUT | `/projects/:id/board` |
| GET | `/projects/:id/epics` |
| GET | `/projects/:id/versions` |
| POST | `/projects/:id/versions` |
| PATCH | `/projects/:id/versions/:versionId` |
| DELETE | `/projects/:id/versions/:versionId` |
| GET | `/projects/:id/members` |
| POST | `/projects/:id/members` |
| DELETE | `/projects/:id/members/:userId` |
| GET | `/projects/:id/columns` |
| POST | `/projects/:id/columns` |
| PATCH | `/projects/:id/columns/:columnId` |
| DELETE | `/projects/:id/columns/:columnId` |
| POST | `/projects/:id/columns/reorder` |
| GET | `/projects/:id/sprints` |
| POST | `/projects/:id/sprints` |
| POST | `/projects/sprints/:sprintId/start` |
| POST | `/projects/sprints/:sprintId/complete` |
| POST | `/projects/teams/members-preview` |

### Tasks (`src/api/tasks.ts`)

**Models:** `Task`, `TaskComment`, `TaskDependency`, `TaskAttachment`, `TaskHistoryEntry`, `SprintTaskStats`

| Method | Endpoint |
|--------|----------|
| GET | `/tasks` (requires `projectId`) |
| GET | `/tasks/archived` |
| GET | `/tasks/sprint-stats` |
| GET | `/tasks/:id` |
| POST | `/tasks` |
| PATCH | `/tasks/:id` |
| POST | `/tasks/bulk` |
| PATCH | `/tasks/:id/rank` |
| PATCH | `/tasks/:id/reorder` |
| PATCH | `/tasks/:id/position` |
| POST | `/tasks/:id/archive` |
| POST | `/tasks/:id/unarchive` |
| DELETE | `/tasks/:id` |
| POST | `/tasks/:id/comments` |
| DELETE | `/tasks/:taskId/comments/:commentId` |
| POST | `/tasks/:id/dependencies` |
| DELETE | `/tasks/:id/dependencies/:dependsOnTaskId` |
| GET | `/tasks/:taskId/history` |
| GET | `/tasks/:taskId/activity` |
| POST | `/tasks/:id/attachments` |
| GET | `/tasks/:id/attachments/:attachmentId/download` |
| DELETE | `/tasks/:id/attachments/:attachmentId` |

---

## 8. Time & HR (`workSessions.ts` + `hrProductivity.ts`)

### Work sessions (`src/api/workSessions.ts`)

**Models:** `WorkSession`, `TaskSession`, `WorkSessionBreak`, `TodaySummary`, `TimeTimelineItem`

| Method | Endpoint | Feature key |
|--------|----------|-------------|
| POST | `/time/checkin` | `hr.attendance` |
| POST | `/time/checkout` | `hr.attendance` |
| POST | `/time/break/start` | `hr.attendance` |
| POST | `/time/break/end` | `hr.attendance` |
| GET | `/time/today` | `hr.attendance` |
| GET | `/time/summary/today` | `hr.attendance` |
| GET | `/time/sessions` | `hr.attendance` |
| GET | `/time/breaks` | `hr.attendance` |
| GET | `/time/timeline` | `hr.attendance` |
| POST | `/time/task/:taskId/start` | `core.pm` |
| POST | `/time/task/:taskId/pause` | `core.pm` |
| POST | `/time/task/:taskId/resume` | `core.pm` |
| POST | `/time/task/:taskId/stop` | `core.pm` |

### HR productivity (`src/api/hrProductivity.ts`)

**Models:** `HrWorkSession`, `HrShift`, `ShiftAssignment`, `LeaveRequest`, `Holiday`, `AttendanceDispute`, `ComplianceReport`, `Target`, `Threshold`, `ExportJob`

| Domain | Key endpoints |
|--------|---------------|
| Check-in requirements | GET `/time/checkin/requirements`, POST `/time/session/validate` |
| Attendance | GET `/time/attendance/me` |
| Shifts | GET/POST/PATCH/DELETE `/time/shifts`, assignments, org default |
| Location / work mode | CRUD `/time/location-policies`, `/time/work-mode-policies` |
| Leave | CRUD `/time/leave-requests`, holidays |
| Disputes | CRUD `/time/disputes`, POST `/time/session/correct` |
| Compliance | GET `/reports/compliance/me`, `/team/:teamId`, `/org` |
| Benchmark | GET `/reports/team-benchmark` |
| Analytics | GET `/reports/analytics/advanced` |
| Targets | GET/POST `/reports/targets`, deactivate |
| Thresholds / alerts | CRUD `/reports/thresholds`, GET alerts |
| Exports | POST `/reports/export`, GET status, GET download |
| Offline reconcile | POST `/time/reconcile`, GET logs |

---

## 9. Activity & monitoring

### Activity (`src/api/activity.ts`)

**Models:** `ActivityLog`, `AppUsageSummary`, `ActivityHourBucket`, `MyActivityTodayData`

| Method | Endpoint |
|--------|----------|
| GET | `/activity` |
| GET | `/activity/:userId/today` |
| GET | `/activity/me/today` |
| GET | `/activity/me/apps` |

### Screenshots (`src/api/screenshots.ts`)

**Models:** `Screenshot`, `MonitoringPolicy`, `ScreenshotListResponse`

| Method | Endpoint |
|--------|----------|
| GET | `/screenshots` |
| GET | `/screenshots/:id` |
| GET | `/screenshots/:id/thumbnail` |
| DELETE | `/screenshots/:id` |
| POST | `/screenshots/purge` |
| POST | `/screenshots/reconcile` |
| GET | `/monitoring/policy` (employee) |

### Monitoring policy (`src/api/monitoringPolicy.ts`)

| Method | Endpoint |
|--------|----------|
| GET | `/admin/monitoring/policy` |
| PATCH | `/admin/monitoring/policy` |
| GET | `/admin/policy/acknowledgements` |
| POST | `/admin/policy/acknowledgements/resend` |

### App classifications (`src/api/appClassifications.ts`)

**Models:** `AppClassification`, `UncategorizedApp`

| Method | Endpoint |
|--------|----------|
| GET | `/app-classifications` |
| POST | `/app-classifications` |
| PATCH | `/app-classifications/:id` |
| DELETE | `/app-classifications/:id` |
| GET | `/app-classifications/uncategorized` |
| GET | `/app-classifications/seen-apps` |

### Agent installations (`src/api/agentInstallations.ts`)

| Method | Endpoint |
|--------|----------|
| GET | `/admin/agents` |
| POST | `/admin/agents/:id/deregister` |

---

## 10. Reports & dashboards

### Reports (`src/api/reports.ts`)

**Models:** `ProductivityReport`, `TeamReport`, `OrgReport`, `ReportsMeResponse`, `ExplainScore`, `TeamBenchmarkResult`, `AdvancedAnalytics`, `ExportJob`, `KpiThreshold`, `KpiAlert`, `Target`

| Method | Endpoint | Role |
|--------|----------|------|
| GET | `/reports/me` | Self |
| GET | `/reports/drilldown` | Manager+ |
| GET | `/reports/explain-score` | Self / manager |
| POST | `/reports/me/generate-daily` | Self |
| GET | `/reports/user/:userId` | Manager+ |
| GET | `/reports/team/:teamId` | Manager+ |
| GET | `/reports/productivity/org` | Org admin |
| GET | `/reports/productivity/team/all` | Manager+ |
| GET | `/reports/manager-dashboard` | Manager+ |
| GET | `/reports/comparison` | Manager+ |
| GET | `/reports/apps/:userId` | Manager+ |
| GET | `/reports/timeline/:userId` | Manager+ |
| GET | `/reports/tasks/performance` | Manager+ |
| GET | `/reports/export-data` | Manager+ |
| POST | `/reports/export` | Manager+ |
| GET | `/reports/export/:exportId/download` | Manager+ |
| GET | `/reports/alerts` | Manager+ |
| GET/POST/PATCH/DELETE | `/reports/thresholds` | Manager+ |
| GET/POST | `/reports/targets` | Manager+ |

### Live dashboard (`src/api/dashboard.ts`)

**Models:** `EmployeeLiveStatus`, `ManagerDashboard`

| Function | Endpoint (approx) |
|----------|-------------------|
| `getEmployeeDashboard` | Live team status for employee view |
| `getManagerDashboard` | Live dashboard for admin |

---

## 11. Communication & voice (`src/api/communication.ts`)

**Models:** `CommChannel`, `CommMessage`, `VoiceRoom`, `VoiceParticipant`, `VoiceJoinResponse`, `ActiveVoiceSession`

| Domain | Key endpoints |
|--------|---------------|
| Channels | GET/POST `/channels`, GET/PATCH `/channels/:id`, archive, members |
| DMs | GET `/channels/dm/:targetUserId` |
| Messages | GET/POST `/channels/:id/messages`, upload, edit, delete, reactions, replies, pin |
| Mute | PUT `/channels/:id/mute` |
| Search | GET message search |
| Voice | POST join/leave/end rooms, GET participants, GET activity, DM call |
| Screen share | POST `/voice/:roomId/screen-share` |
| Diagnostics | POST `/voice/:roomId/diagnostics` |

**Realtime:** Socket.IO via `useWebSocket` — message events, typing, voice presence.

---

## 12. Notifications & webhooks

### Notifications (`src/api/notifications.ts`)

**Models:** `Notification`, `NotificationPreferences`

| Method | Endpoint |
|--------|----------|
| GET | `/notifications` |
| PATCH | `/notifications/:id/read` |
| POST | `/notifications/mark-all-read` |
| GET | `/notifications/unread-count` |
| DELETE | `/notifications/:id` |
| GET/PATCH | `/notifications/preferences` |

### Webhooks (`src/api/webhooks.ts`)

**Models:** `Webhook`, `WebhookDelivery`

| Method | Endpoint |
|--------|----------|
| GET | `/notifications/webhooks` |
| POST | `/notifications/webhooks` |
| PATCH | `/notifications/webhooks/:id` |
| DELETE | `/notifications/webhooks/:id` |
| POST | `/notifications/webhooks/:id/test` |
| GET | `/notifications/webhooks/:id/deliveries` |
| POST | `/notifications/deliveries/:deliveryId/retry` |

---

## 13. Audit (`src/api/audit.ts`)

**Models:** `AuditLog`

| Method | Endpoint |
|--------|----------|
| GET | `/admin/audit-logs` |

Query: `page`, `limit`, `userId`, `action`, `resourceType`, `startDate`, `endDate`

---

## 14. Notion workspace (`src/features/notion/api/notionApi.ts`)

**Models:** `NotionPageSummary`, `NotionPageDetail`, `NotionBlock`, `NotionCollaborator`, `NotionComment`, `NotionShareLink`

| Method | Endpoint |
|--------|----------|
| GET/POST | `/notion/pages` |
| GET/PATCH/DELETE | `/notion/pages/:pageId` |
| PATCH | `/notion/pages/reorder` |
| GET | `/notion/pages/:pageId/kanban` |
| PUT/PATCH/DELETE | `/notion/pages/:pageId/blocks` |
| POST | `/notion/pages/:pageId/images` |
| CRUD | `/notion/pages/:pageId/collaborators` |
| CRUD | `/notion/pages/:pageId/comments` |
| CRUD | `/notion/pages/:pageId/share` |
| GET | `/public/notion/pages/:shareToken` (public, no auth) |

**Entitlement:** `workspace.notion`

---

## 15. Meetings (`src/features/meetings/api/meetingsApi.ts`)

**Models:** `Meeting`, `MeetingParticipant`, `MeetingJoinResponse`, `PublicMeetingPreview`

| Method | Endpoint |
|--------|----------|
| GET/POST | `/meetings` |
| GET/PATCH/DELETE | `/meetings/:meetingId` |
| POST/DELETE | `/meetings/:meetingId/participants` |
| POST | `/meetings/:meetingId/join` |
| POST | `/meetings/:meetingId/leave` |
| POST | `/meetings/:meetingId/end` |
| POST | `/meetings/:meetingId/regenerate-passcode` |
| GET/POST | `/public/meetings/:joinToken` (guest join) |

**Entitlement:** `collab.meetings`  
**Realtime:** LiveKit (WebRTC) for video

---

## 16. Feature entitlements (JWT gating)

Routes and sidebar items are gated by `entitlements[]` from JWT.

| Key | APIs / pages affected |
|-----|----------------------|
| `core.pm` | Projects, tasks, teams |
| `core.chat` | Communication |
| `hr.attendance` | Work sessions, time history |
| `hr.leave` | Leave pages |
| `hr.disputes` | Disputes |
| `monitor.agent` | Agent download |
| `monitor.screenshots` | Screenshots, activity monitor |
| `reports.productivity` | Dashboards, reports |
| `reports.exports` | Report exports |
| `collab.meetings` | Meetings |
| `collab.voice` | Voice rooms |
| `workspace.notion` | Notion |
| `integrations.webhooks` | Webhooks |
| `security.audit` | Audit logs |

Full list: `src/types/billing.ts` → `FEATURE_KEYS`

---

## 17. Frontend routes (public vs authenticated)

| Route | APIs used |
|-------|-----------|
| `/login` | POST `/auth/login` |
| `/login/select-org` | POST `/auth/login/select-org` |
| `/signup` | POST `/auth/register`, `/auth/login` |
| `/pricing` | GET `/billing/plans` |
| `/invite`, `/auth/invite/:token` | POST `/auth/invite/accept` |
| `/billing/success` | POST `/auth/refresh` |
| `/admin/settings/billing` | GET `/billing/subscription`, POST checkout/portal |
| `/employee/*`, `/admin/*` | Domain APIs above |

---

## 18. Current status summary

| Area | Status | Notes |
|------|--------|-------|
| Auth + multi-org | ✅ Done | Org picker, switcher, subdomain redirect |
| Billing / SaaS APIs | ✅ Done | Plans, checkout, entitlements, `GET /billing/usage` wired |
| **SaaS UX (usage, locks, upgrade)** | ❌ Not built | **→ [06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md](rwptms/docs/frontend/06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md)** |
| Invite accept | ✅ Done | Uses tokens from accept response |
| Projects & tasks | ✅ Done | Kanban, sprints, epics |
| Time & HR | ✅ Done | Attendance, leave, disputes, compliance |
| Reports | ✅ Done | Productivity, exports, KPI |
| Communication | ✅ Done | Chat + voice + Socket.IO |
| Meetings | ✅ Done | LiveKit video |
| Notion | ✅ Done | Wiki / workspace |
| Monitoring | ✅ Done | Screenshots, activity, policy |
| Admin governance | ✅ Done | Users, webhooks, audit |
| Super admin | ❌ Removed | Separate admin portal |
| E2E with live backend | ⏳ Pending | Needs staging verification |
| Git commit / deploy | ⏳ Pending | Local changes only |

---

## 19. Related docs

| Doc | Purpose |
|-----|---------|
| [06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md](rwptms/docs/frontend/06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md) | **Phased plan:** usage meters, quota locks, upgrade UX |
| [37-frontend-saas-backend-handoff-status.md](./37-frontend-saas-backend-handoff-status.md) | SaaS backend verification checklist |
| [01-auth.md](./01-auth.md) | Auth API detail |
| [32-billing-frontend-integration.md](./32-billing-frontend-integration.md) | Billing API detail |
| [SYSTEM_OVERVIEW_AND_API_GUIDE.md](./SYSTEM_OVERVIEW_AND_API_GUIDE.md) | Full backend API index |
| [23-theme-colors.md](./23-theme-colors.md) | UI theme tokens |

---

## 20. Quick file reference

```
src/api/
  auth.ts              → /auth/*
  billing.ts           → /billing/*
  users.ts             → /users/*
  organizations.ts     → /organizations/*
  teams.ts             → /teams/*
  projects.ts          → /projects/*
  tasks.ts             → /tasks/*
  workSessions.ts      → /time/* (sessions)
  hrProductivity.ts    → /time/* (HR), /reports/* (compliance)
  activity.ts          → /activity/*
  screenshots.ts       → /screenshots/*
  monitoringPolicy.ts  → /admin/monitoring/*
  reports.ts           → /reports/*
  dashboard.ts         → live dashboard
  communication.ts     → /channels/*, /voice/*
  notifications.ts     → /notifications/*
  webhooks.ts          → /notifications/webhooks/*
  audit.ts             → /admin/audit-logs
  appClassifications.ts
  agentInstallations.ts

src/types/
  index.ts             → core models
  auth.ts              → login / multi-org
  billing.ts           → SaaS / entitlements
  hrProductivity.ts    → HR models
  communication.ts     → chat / voice

src/features/
  notion/api/notionApi.ts
  meetings/api/meetingsApi.ts
```

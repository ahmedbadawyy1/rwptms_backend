# RWPTMS Portal — System Overview & API Guide

This document describes **what the Taskio (RWPTMS) web portal is**, **which APIs it uses**, and **how requests are handled** in the frontend. Use it as the main entry point; domain-specific contracts live in other files under `docs/`.

---

## 1. What This System Is

**Product:** RWPTMS Web Portal, branded **Taskio** in the UI.

**Purpose:** A workforce and project time-management platform for remote and hybrid teams. It covers attendance, productivity monitoring, tasks and projects, HR workflows, reporting, team communication, video meetings, and an internal wiki.

**Type:** Single-page application (SPA). All business logic runs on a backend API gateway; the portal is a React client that calls REST, Socket.IO, and LiveKit.

### Portals and roles

| Portal | Base path | Roles | API |
|--------|-----------|-------|-----|
| Employee | `/employee/*` | `employee` | `/v1/*` workspace JWT |
| Admin / Manager | `/admin/*` | `manager`, `org_admin` | `/v1/*` workspace JWT |

Route guards (`EmployeeGuard`, `AdminGuard`, `RoleGuard` in `src/routes/guards.tsx`) enforce access by role.

> **SaaS note:** `super_admin` was removed from the customer plane. Taskio staff use a **separate admin portal** (`admin.taskio.digital`) with `/v1/platform/*` APIs — not part of this workspace SPA. See [api/33-taskio-admin-portal.md](api/33-taskio-admin-portal.md).

> **Billing:** `org_admin` manages subscription via `/v1/billing/*`. Feature access is gated by JWT `entitlements[]`. See [api/35-customer-portal-saas-frontend-guide.md](api/35-customer-portal-saas-frontend-guide.md) and [api/32-billing-frontend-integration.md](api/32-billing-frontend-integration.md).

### Main feature areas

| Area | What it does | Key routes |
|------|--------------|------------|
| **Auth** | Login, MFA, password reset, invite accept | `/login`, `/mfa`, `/invite` |
| **Work sessions** | Check-in/out, breaks, task timers | `/employee/session`, `/employee/history` |
| **HR productivity** | Attendance, leave, disputes, shifts, policies | `/employee/today`, `/admin/leave-management` |
| **Projects & tasks** | Kanban, sprints, epics, dependencies | `/employee/projects`, `/admin/projects` |
| **Reports** | Personal, team, org analytics and exports | `/employee/reports`, `/admin/reports-export` |
| **Monitoring** | Activity, screenshots, app classifications | `/employee/activity`, `/admin/monitoring` |
| **Communication** | Channels, DMs, voice rooms | `/employee/communication` |
| **Meetings** | Scheduled video calls (LiveKit) | `/employee/meetings`, `/meet/:token` |
| **Notion workspace** | Block editor pages, sharing | `/employee/notion` |
| **Governance** | Users, teams, webhooks, audit, org settings, **billing** | `/admin/users`, `/admin/audit-logs`, `/admin/settings/billing` |
| **Desktop agent** | Download monitoring agent bundles | `/agentbuild/*` |

See `SYSTEM_FEATURES_PRESENTATION.md` for a full route-by-route catalog.

---

## 2. Tech Stack

| Layer | Technology |
|-------|------------|
| UI | React 19, TypeScript, Tailwind CSS, Radix UI |
| Build | Vite 7 |
| Routing | React Router v6 |
| HTTP client | **Axios** (one shared instance) |
| Server state | **TanStack React Query v5** |
| Client state | **Zustand** |
| Realtime events | **Socket.IO** |
| Video / voice | **LiveKit** (`livekit-client`) |
| Forms | React Hook Form + Zod |
| i18n | i18next (English + Arabic, RTL) |

**Not used:** RTK Query, Zoom SDK (meetings use LiveKit; `ZoomMeetingView` is UI naming only).

---

## 3. Architecture

```
rwptms-portal/src/
├── api/                    # Domain REST modules (22 files)
├── features/
│   ├── meetings/           # Meeting UI + meetingsApi.ts
│   ├── notion/             # Wiki + notionApi.ts
│   └── communication/      # Voice bar components
├── pages/                  # Route pages (auth, employee, admin, public)
├── components/             # Shared UI
├── hooks/                  # WebSocket, work session, comm socket
├── stores/                 # Zustand (auth, work session, tasks, etc.)
├── lib/
│   ├── axios.ts            # HTTP client + interceptors
│   ├── queryClient.ts      # React Query defaults
│   ├── socket.ts           # Socket.IO singleton
│   └── queryKeys/          # Cache key factories
├── config/env.ts           # Environment helpers
└── routes/router.tsx       # App routing
```

### Data flow pattern

```
Page / Hook
  → useQuery / useMutation (React Query)
    → api/*.ts function
      → axios instance (src/lib/axios.ts)
        → Backend gateway (VITE_API_BASE_URL)
```

Realtime updates can also arrive via **Socket.IO** and patch React Query caches or Zustand stores directly.

---

## 4. External Services

| Service | Purpose | Connection |
|---------|---------|------------|
| **RWPTMS API Gateway** | All REST business logic | `VITE_API_BASE_URL` (include `/v1`) |
| **ws-gateway** | Realtime events (check-in, tasks, notifications) | `VITE_RWPTMS_WS_URL` or `VITE_WS_URL` |
| **LiveKit** | Voice rooms + video meetings | Token from API; connect to `livekitWsUrl` |
| **Object storage (MinIO)** | Screenshots, attachments | Signed URLs returned by API |
| **Desktop agent** | Employee activity capture | Static ZIPs from `/agentbuild/` |

**Production defaults (Task.io):**

- Socket.IO: `wss://ws.taskio.digital`
- LiveKit: `wss://rtc.taskio.digital`

---

## 5. Environment Variables

| Variable | Purpose | Default |
|----------|---------|---------|
| `VITE_API_BASE_URL` | REST gateway root (must include `/v1`) | Dev: `http://{hostname}:3000/v1` |
| `VITE_RWPTMS_WS_URL` | Socket.IO URL (preferred) | Prod: `wss://ws.taskio.digital` |
| `VITE_WS_URL` | Socket.IO URL (legacy alias) | Dev: `http://{hostname}:3011` |
| `VITE_LIVEKIT_WS_URL` / `VITE_LIVEKIT_URL` | LiveKit signaling override | From join API if unset |
| `VITE_REALTIME_ENABLED` | Enable WebSocket + LiveKit warmup | `true` unless `"false"` |
| `VITE_DEBUG_API` | Log all API requests/responses | On in dev |

Defined in `src/config/env.ts`. No `.env` files are committed; values are injected at build time.

---

## 6. API Endpoints by Domain

All paths are **relative to `VITE_API_BASE_URL`**. Example: base `https://api.example.com/v1` + `/auth/login` → full URL `https://api.example.com/v1/auth/login`.

Response shape (standard):

```json
{
  "success": true,
  "data": { ... },
  "meta": { "page": 1, "perPage": 20, "total": 100 },
  "requestId": "..."
}
```

Errors:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable message",
    "request_id": "..."
  }
}
```

### 6.1 Auth — `src/api/auth.ts`

| Method | Path | Auth |
|--------|------|------|
| POST | `/auth/login` | Public — may return `org_selection_required` |
| POST | `/auth/login/select-org` | Public — exchange `login_session` + `orgId` |
| GET | `/auth/memberships` | Bearer |
| POST | `/auth/switch-org` | Bearer |
| POST | `/auth/register` | Public |
| POST | `/auth/logout` | Bearer |
| POST | `/auth/refresh` | Body: `{ refresh_token }`, no Bearer |
| GET | `/auth/me` | Bearer |
| PATCH | `/auth/me` | Bearer |
| POST/GET/DELETE | `/auth/me/avatar` | Bearer |
| POST | `/auth/change-password` | Bearer |
| GET | `/auth/sessions` | Bearer |
| POST | `/auth/sessions/revoke-others` | Bearer |
| POST | `/auth/forgot-password` | Public |
| POST | `/auth/reset-password` | Public |
| POST | `/auth/mfa/setup`, `/auth/mfa/verify`, `/auth/mfa/disable` | Bearer |
| POST | `/auth/mfa/challenge` | Public (MFA step 2) |
| POST | `/auth/invite/accept` | Public |
| GET | `/auth/invite/validate?token=` | Public |

### 6.2 Users — `src/api/users.ts`

| Method | Path |
|--------|------|
| GET | `/users`, `/users/org-peers`, `/users/:id` |
| PATCH | `/users/:id` |
| POST | `/users/invite`, `/users/invite-bulk`, `/users/:id/invite-resend` |
| DELETE | `/users/:id/pending-invite` |
| POST | `/users/:id/deactivate` |
| GET | `/users/:id/activity-summary` |
| GET/POST | `/users/:userId/avatar` |

### 6.3 Organizations — `src/api/organizations.ts`

| Method | Path |
|--------|------|
| GET/PATCH | `/organizations/me` |

### 6.4 Teams — `src/api/teams.ts`

| Method | Path |
|--------|------|
| GET/POST | `/teams` |
| PATCH/DELETE | `/teams/:id` |
| POST/DELETE | `/teams/:id/members`, `/teams/:id/members/:userId` |

### 6.5 Projects — `src/api/projects.ts`

| Method | Path |
|--------|------|
| GET/POST | `/projects` |
| GET/PATCH | `/projects/:id` |
| PATCH | `/projects/:id/ownership` |
| POST | `/projects/:id/archive`, `/projects/:id/unarchive` |
| GET | `/projects/:id/stats`, `/kanban`, `/board`, `/epics` |
| PUT | `/projects/:id/board` |
| GET/POST/PATCH/DELETE | `/projects/:id/versions`, `/columns`, `/sprints`, `/members` |
| POST | `/projects/sprints/:sprintId/start`, `/complete` |

### 6.6 Tasks — `src/api/tasks.ts`

| Method | Path |
|--------|------|
| GET | `/tasks`, `/tasks/archived`, `/tasks/sprint-stats` |
| POST | `/tasks`, `/tasks/bulk` |
| GET/PATCH/DELETE | `/tasks/:id` |
| PATCH | `/tasks/:id/status`, `/reorder`, `/position`, `/rank`, `/update` |
| POST | `/tasks/:id/archive`, `/unarchive` |
| POST/DELETE | `/tasks/:taskId/comments`, `/dependencies` |
| GET | `/tasks/:taskId/history`, `/activity` |
| GET/POST/DELETE | `/tasks/:taskId/attachments` |

### 6.7 Time & work sessions — `src/api/workSessions.ts`

| Method | Path |
|--------|------|
| POST | `/time/checkin`, `/time/checkout` |
| POST | `/time/break/start`, `/time/break/end` |
| GET | `/time/sessions`, `/time/timeline`, `/time/summary/today`, `/time/breaks` |
| POST | `/time/task/:taskId/start`, `/pause`, `/resume`, `/stop` |

### 6.8 HR productivity — `src/api/hrProductivity.ts`

| Method | Path |
|--------|------|
| GET | `/time/checkin-requirements/me`, `/time/session/validate`, `/time/attendance/me` |
| CRUD | `/time/shifts`, `/time/shift-assignments`, `/time/location-policies`, `/time/work-mode-policies` |
| CRUD | `/time/leave-requests`, `/time/holidays`, `/time/disputes` |
| POST | `/time/disputes/:id/review`, `/time/session/correct`, `/time/reconcile/offline` |
| GET | `/time/reconcile/logs` |

See `FRONTEND_API_CONTRACT_HR_PRODUCTIVITY.md` and `05-time.md`.

### 6.9 Dashboard — `src/api/dashboard.ts`

| Method | Path |
|--------|------|
| GET | `/dashboard/employee` |
| GET | `/reports/manager-dashboard` |

### 6.10 Reports & KPI — `src/api/reports.ts`, `src/api/kpi.ts`

| Method | Path |
|--------|------|
| GET | `/reports/me`, `/reports/user/:userId`, `/reports/team/:teamId`, `/reports/org` |
| GET | `/reports/drilldown`, `/reports/explain-score`, `/reports/manager-dashboard` |
| GET | `/reports/productivity/team/all`, `/reports/productivity/org`, `/reports/analytics/advanced` |
| GET | `/reports/compliance/me`, `/reports/compliance/org`, `/reports/compliance/team/:teamId` |
| CRUD | `/reports/thresholds`, `/reports/targets` |
| GET/PATCH | `/reports/alerts` |
| GET/POST | `/reports/export-data`, `/reports/export`, `/reports/export/:exportId/download` |

See `FRONTEND_REPORTS_API_HANDLING_GUIDE.md` and `08-reports.md`.

### 6.11 Activity — `src/api/activity.ts`

| Method | Path |
|--------|------|
| GET | `/activity`, `/activity/me/today`, `/activity/me/apps`, `/activity/:userId/today` |

### 6.12 Screenshots & monitoring — `src/api/screenshots.ts`, `src/api/monitoringPolicy.ts`

| Method | Path |
|--------|------|
| GET/DELETE | `/screenshots`, `/screenshots/:id`, `/screenshots/:id/thumbnail` |
| POST | `/screenshots/purge`, `/screenshots/reconcile-minio` |
| GET | `/monitoring/policy/me` |
| GET/PATCH | `/admin/policy` |
| GET/POST | `/admin/policy/acknowledgements`, `/admin/policy/acknowledgements/resend` |

### 6.13 App classifications — `src/api/appClassifications.ts`

| Method | Path |
|--------|------|
| GET/POST/PATCH/DELETE | `/app-classifications`, `/app-classifications/:id` |
| GET | `/app-classifications/uncategorized`, `/app-classifications/seen-apps` |

### 6.14 Notifications & webhooks — `src/api/notifications.ts`, `src/api/webhooks.ts`

| Method | Path |
|--------|------|
| GET/PATCH/POST | `/notifications`, `/notifications/:id/read`, `/notifications/mark-all-read` |
| GET/PATCH | `/notifications/unread-count`, `/notifications/preferences` |
| CRUD | `/notifications/webhooks`, `/notifications/webhooks/:id/test` |
| GET/POST | `/notifications/webhooks/:webhookId/deliveries`, `/notifications/deliveries/:deliveryId/retry` |

### 6.15 Communication — `src/api/communication.ts`

| Method | Path |
|--------|------|
| CRUD | `/channels`, `/channels/:channelId/members` |
| GET/POST | `/channels/:channelId/messages`, `/channels/:channelId/messages/upload` |
| PUT/DELETE | `/messages/:messageId` |
| POST | `/messages/:messageId/reactions`, `/messages/:messageId/pin` |
| GET/POST | `/messages/:parentMessageId/replies`, `/messages/search` |
| GET/POST | `/channels/:channelId/voice` |
| POST | `/voice/:roomId/join`, `/voice/:roomId/leave`, `/voice/leave-all` |
| GET/POST | `/voice/:roomId/participants`, `/voice/activity`, `/voice/dm/:targetUserId` |
| POST | `/voice/:roomId/diagnostics`, `/voice/:roomId/screen-share` |

See `FRONTEND_COMMUNICATION.md` and `25-communication-system.md`.

### 6.16 Meetings — `src/features/meetings/api/meetingsApi.ts`

| Method | Path | Auth |
|--------|------|------|
| GET/POST | `/meetings` | Bearer |
| GET/PATCH/DELETE | `/meetings/:meetingId` | Bearer |
| POST/DELETE | `/meetings/:meetingId/participants` | Bearer |
| POST | `/meetings/:meetingId/join` | Returns `livekitToken`, `livekitWsUrl` |
| POST | `/meetings/:meetingId/leave`, `/meetings/:meetingId/end` | Bearer |
| GET/POST | `/public/meetings/:joinToken`, `/public/meetings/:joinToken/join` | Public |

### 6.17 Notion workspace — `src/features/notion/api/notionApi.ts`

| Method | Path |
|--------|------|
| CRUD | `/notion/pages`, `/notion/pages/:pageId` |
| PATCH | `/notion/pages/reorder` |
| GET/PUT/PATCH/DELETE | `/notion/pages/:pageId/blocks`, `/kanban`, `/collaborators`, `/comments`, `/share` |
| POST | `/notion/pages/:pageId/images` |
| GET | `/public/notion/pages/:shareToken` (public) |

### 6.18 Audit & agents — `src/api/audit.ts`, `src/api/agentInstallations.ts`

| Method | Path |
|--------|------|
| GET | `/admin/audit-logs`, `/admin/audit-logs/:id` |
| GET/POST | `/admin/agents`, `/admin/agents/:id/deregister` |

### 6.19 Billing & subscription — `src/api/billing.ts`

| Method | Path | Auth |
|--------|------|------|
| GET | `/billing/plans` | Public |
| POST | `/billing/offers/validate` | Public |
| POST | `/billing/checkout` | `org_admin` |
| POST | `/billing/portal` | `org_admin` |
| GET | `/billing/subscription` | `org_admin` |
| GET | `/billing/usage` | `org_admin` |

See [api/32-billing-frontend-integration.md](api/32-billing-frontend-integration.md) and [api/35-customer-portal-saas-frontend-guide.md](api/35-customer-portal-saas-frontend-guide.md).

> **Removed from workspace SPA:** `/superadmin` routes and `/v1/super-admin/*` APIs. Taskio platform management lives in the separate admin portal (`/v1/platform/*`).

---

## 7. How API Handling Works

### 7.1 Axios client (`src/lib/axios.ts`)

One shared Axios instance is created with:

- `baseURL`: from `getApiBaseUrl()` (`src/config/env.ts`)
- `withCredentials: true`

**Request interceptor:**

1. Reads `accessToken` from `useAuthStore` (Zustand).
2. Sets `Authorization: Bearer <token>` on every request.
3. Skips auth when `skipAuth: true` is set (public endpoints like login).
4. Logs method, URL, params, and body when `VITE_DEBUG_API` is enabled.

**Response interceptor — token refresh:**

1. On `401` or error codes like `TOKEN_EXPIRED`, calls `POST /auth/refresh` with the stored refresh token.
2. Queues concurrent failed requests while refresh is in progress (avoids refresh storms).
3. On success: saves new token pair, retries the original request.
4. On failure: clears auth + React Query cache and redirects to `/login?session_expired=true`.

**Error normalization:**

- Platform errors: `{ success: false, error: { code, message, request_id } }`
- Fatal session errors handled by `shouldForceLogoutForApiError()` in `src/utils/sessionAuth.ts`

Public endpoints use `skipAuth: true` (typed in `src/types/axios-augment.d.ts`).

### 7.2 React Query (`src/lib/queryClient.ts`)

| Setting | Value |
|---------|-------|
| `staleTime` | 30 seconds |
| Retry | Max 2; skip 401, 403, 5xx |
| `refetchOnWindowFocus` | `true` |
| `refetchOnReconnect` | `true` |
| Mutation errors | Sonner toast + console log |

Query keys are centralized in `src/lib/queryKeys/` (meetings, notion, hrProductivity, users, projects).

**Typical usage in a page:**

```tsx
const { data } = useQuery({
  queryKey: queryKeys.tasks.list(filters),
  queryFn: () => listTasks(filters),
});

const mutation = useMutation({
  mutationFn: createTask,
  onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.tasks.all }),
});
```

### 7.3 Auth flow (`src/stores/authStore.ts`)

```
Central login (login.taskio.digital)
  → POST /auth/login (skipAuth)
  → If org_selection_required: show org picker → POST /auth/login/select-org { login_session, orgId }
  → If MFA required: store mfaToken → POST /auth/mfa/challenge (optional orgId / workspaceSlug)
  → Save access_token + refresh_token to localStorage
  → Redirect to data.workspaceUrl (https://{slug}.taskio.digital)

Workspace login ({slug}.taskio.digital)
  → POST /auth/login — gateway injects workspaceSlug from host; single-org users get tokens immediately

Org switcher (in workspace shell)
  → GET /auth/memberships
  → POST /auth/switch-org { orgId, refresh_token }
  → Redirect to new workspaceUrl; clear React Query cache

  → Decode JWT: role, orgPlan, subscriptionStatus, entitlements
  → GET /auth/me (if user not in login response)
  → Navigate by role (employee → /employee/dashboard, manager/org_admin → /admin/dashboard)

App load (RehydrateAuth)
  → If token exists but no user → GET /auth/me

Logout
  → POST /auth/logout
  → Tear down LiveKit/voice
  → Clear Zustand + React Query cache
```

See [36-multi-org-login.md](./api/36-multi-org-login.md) for multi-org contracts.

Tokens stored in localStorage: `rwptms_access_token`, `rwptms_refresh_token`.

### 7.4 Realtime — Socket.IO (`src/lib/socket.ts`)

- Connects when user is authenticated (via `useWebSocket()` in layouts).
- Handshake: `{ auth: { token: accessToken } }`, websocket transport only.
- Events include: `employee:checkin`, `employee:checkout`, `task:status_changed`, `notification:new`.
- Auth errors trigger token refresh or force logout (same as REST).
- Communication-specific events handled in `useCommunicationSocket()` — patches message caches in React Query.

### 7.5 LiveKit (voice + meetings)

LiveKit is **not** called directly with API keys. The backend issues a short-lived token:

```
POST /voice/:roomId/join          → { livekitToken, livekitWsUrl }
POST /meetings/:meetingId/join    → { livekitToken, livekitWsUrl }
```

The frontend connects with `livekit-client` using those values. URL resolution is in `src/utils/livekitUrl.ts`.

### 7.6 State management split

| Concern | Tool |
|---------|------|
| Lists, details, paginated data | React Query |
| Auth tokens and user profile | Zustand `authStore` |
| Active check-in session | Zustand `workSessionStore` + React Query |
| Realtime task/notification patches | Zustand `taskStore`, `notificationStore` |
| Voice/meeting UI session | Zustand `communicationStore`, `meetingStore` |
| Theme and language | Zustand `uiStore` |

---

## 8. End-to-End Flow Examples

### Check-in

```
WorkSessionPage
  → useWorkSession()
    → GET /time/sessions (today's session)
    → POST /time/checkin on button click
    → invalidateQueries(workSession, dashboard)
  ← Socket.IO 'employee:checkin' may update workSessionStore
  ← Admin LiveDashboard refetches GET /reports/manager-dashboard
```

### Join a meeting

```
MeetingDetailPage
  → disconnectVoiceBeforeMeeting()   // avoid voice + meeting conflict
  → POST /meetings/:id/join
  ← { livekitToken, livekitWsUrl }
  → meetingStore.startSession(...)
  → LiveKitRoom + ZoomMeetingView (LiveKit UI)
```

Public guests: `GET /public/meetings/:token` → `POST /public/meetings/:token/join`.

### Send a chat message

```
CommunicationPage
  → GET /channels
  → GET /channels/:id/messages (infinite query)
  → POST /channels/:id/messages on send

Parallel:
  useCommunicationSocket listens 'message:new'
    → append to React Query cache (deduped)
```

### Session refresh on expired JWT

```
Any API call → 401 TOKEN_EXPIRED
  → axios interceptor queues request
  → POST /auth/refresh { refresh_token }
  → setAccessToken(new pair)
  → retry original request

Refresh fails:
  → authStore.logout() + queryClient.clear()
  → redirect to /login?session_expired=true
```

---

## 9. Related Documentation

| Topic | File |
|-------|------|
| **SaaS billing & portal migration** | `api/35-customer-portal-saas-frontend-guide.md` |
| Billing API detail | `api/32-billing-frontend-integration.md` |
| Taskio admin portal (separate app) | `api/33-taskio-admin-portal.md`, `api/34-admin-portal-frontend-plan.md` |
| Feature catalog (routes) | `SYSTEM_FEATURES_PRESENTATION.md` |
| Work sessions | `work-session-api-contract.md`, `05-time.md` |
| HR productivity | `FRONTEND_API_CONTRACT_HR_PRODUCTIVITY.md` |
| Projects & tasks | `FRONTEND_PROJECTS_AND_TASKS.md`, `04-tasks.md` |
| Reports | `FRONTEND_REPORTS_API_HANDLING_GUIDE.md`, `08-reports.md` |
| Communication | `FRONTEND_COMMUNICATION.md`, `25-communication-system.md` |
| Realtime / live dashboard | `FRONTEND_REALTIME_INTEGRATION_2026.md`, `live-team-dashboard-api-contract.md` |
| Employee dashboard | `19-employee-dashboard-portal.md` |
| Screen sharing | `29-screen-sharing-implementation.md` |

---

## 10. Quick Reference

| Question | Answer |
|----------|--------|
| Where are API functions? | `src/api/*.ts` + `src/features/*/api/*.ts` |
| Where is the HTTP client? | `src/lib/axios.ts` |
| How is auth attached? | Bearer token from `authStore` via request interceptor |
| How are tokens refreshed? | Automatic on 401 via `POST /auth/refresh` |
| How is server data cached? | TanStack React Query (`staleTime: 30s`) |
| How do live updates work? | Socket.IO events + optional LiveKit for media |
| Does the portal call Zoom? | No — meetings use LiveKit tokens from the backend |
| What is the API base path? | `VITE_API_BASE_URL` (must include `/v1`) |
| Where is super admin / plan builder? | Separate Taskio admin portal — `api/33-taskio-admin-portal.md` |
| How are features gated by plan? | JWT `entitlements[]` — see `api/35-customer-portal-saas-frontend-guide.md` |

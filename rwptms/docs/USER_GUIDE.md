# User Guide

## Document Information

| Field | Value |
|-------|-------|
| **System Name** | RWPTMS (Remote Workforce Productivity & Task Management System), product brand **Taskio** |
| **Software Version** | `0.0.1` (as declared in `package.json`) |
| **Document Version** | 1.0 |
| **Author** | Technical Documentation (generated from repository source and API contracts) |
| **Date** | 13 July 2026 |
| **Copyright Notice** | © Taskio / RWPTMS. All rights reserved. This documentation describes proprietary software functionality. |
| **Confidentiality Statement** | This document is confidential. It is intended for authorized licensees, operators, auditors, and intellectual-property registration purposes. Unauthorized distribution is prohibited. |

### Source of Truth and Accuracy Notice

This User Guide was produced by analyzing the **RWPTMS backend monorepo** (`apps/`, `libs/shared/`, gateway controllers, TypeORM entities, environment templates, and existing technical documentation under `docs/`).

| Client application | Status in this repository |
|--------------------|---------------------------|
| Customer Workspace Portal (React SPA) | **Source not present** — UI routes and screens are documented from API contracts and frontend handoff docs (`docs/frontend/`, `docs/api/`). |
| Platform Admin Portal | **Source removed** — routes verified from compiled remnants under `dist/admin-portal/` and handoff docs. |
| Flutter mobile / desktop agent apps | **Docs only** (`docs/flutter-mobile/`, `docs/agent/`). |

Where a UI control cannot be verified from runnable frontend source in this tree, the text is marked **Requires Developer Confirmation.**

Backend APIs, roles, entitlements, entities, and workflows described below are verified against NestJS services and shared libraries unless otherwise noted.

---

# Table of Contents

1. [Introduction](#1-introduction)
2. [System Requirements](#2-system-requirements)
3. [System Architecture Overview](#3-system-architecture-overview)
4. [Installation](#4-installation)
5. [Login](#5-login)
6. [Dashboard](#6-dashboard)
7. [Complete Feature Documentation](#7-complete-feature-documentation)
8. [Screen Documentation](#8-screen-documentation)
9. [Forms](#9-forms)
10. [Workflows](#10-workflows)
11. [User Roles & Permissions](#11-user-roles--permissions)
12. [Notifications](#12-notifications)
13. [Reports](#13-reports)
14. [Search & Filtering](#14-search--filtering)
15. [Settings](#15-settings)
16. [Error Handling](#16-error-handling)
17. [Security](#17-security)
18. [Frequently Asked Questions](#18-frequently-asked-questions)
19. [Troubleshooting](#19-troubleshooting)
20. [Glossary](#20-glossary)
21. [Appendix](#21-appendix)

Companion documents:

- [ADMIN_GUIDE.md](./ADMIN_GUIDE.md) — Platform operator guide
- [INSTALLATION_GUIDE.md](./INSTALLATION_GUIDE.md) — Deployment and environment setup
- [API_OVERVIEW.md](./API_OVERVIEW.md) — Gateway API domains
- [DATABASE_OVERVIEW.md](./DATABASE_OVERVIEW.md) — Database-per-service summary
- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — Operational troubleshooting

---

# 1. Introduction

## 1.1 Purpose of the System

RWPTMS / Taskio is a multi-tenant workforce productivity and task management platform. It enables organizations to:

- Authenticate users and manage organization membership
- Plan and execute projects and tasks (including Kanban workflows)
- Record work sessions, breaks, leave, shifts, and attendance disputes
- Collect desktop-agent activity and policy-based screenshots
- Generate productivity reports and exports
- Collaborate via chat channels, voice rooms, scheduled video meetings, and a wiki (Notion-style pages)
- Manage subscriptions, entitlements, support tickets, and GDPR compliance jobs

The product principle implemented in backend services is: **plan work, execute work, verify work, and report work.**

## 1.2 Scope

This guide covers:

- End-user and organization-admin use of the **Customer Workspace** plane (`/v1/*`, JWT audience `workspace`)
- High-level orientation to the **Platform Admin** plane (`/v1/platform/*`, JWT audience `platform`) — detail in [ADMIN_GUIDE.md](./ADMIN_GUIDE.md)
- Backend capabilities that power web, mobile, and desktop-agent clients

Out of scope for pixel-perfect UI claims: any screen whose React/Flutter source is not present in this repository (marked where applicable).

## 1.3 Intended Users

| User type | Description |
|-----------|-------------|
| **Employee** | Executes tasks, checks in/out, views personal reports, uses chat/meetings/wiki (as entitled). |
| **Manager** | Oversees teams, projects, attendance approvals, monitoring views, and team reports. |
| **Organization Admin (`org_admin`)** | Full org governance: users, billing, monitoring policy, SSO/SCIM/API keys, compliance, audit. |
| **Platform Admin / Platform Support** | Taskio staff operating the SaaS control plane (separate portal and JWT). |
| **External meeting guest** | Joins a meeting via public join token (no workspace login required). |
| **Desktop agent** | Machine client that registers, heartbeats, and uploads activity/screenshots using agent authentication. |

## 1.4 Business Overview

Organizations register or are provisioned as tenants. Each tenant has users with roles, optional teams, projects, and a subscription plan that grants **entitlement feature keys** (for example `core.pm`, `hr.attendance`, `monitor.screenshots`). Feature access is enforced by the API gateway and services; client UIs are expected to hide unavailable modules based on JWT `entitlements[]`.

## 1.5 Key Benefits

| Benefit | Mechanism in product |
|---------|----------------------|
| Unified work tracking | Projects, tasks, worklogs, and work sessions |
| Attendance compliance | Check-in/out, breaks, leave, shifts, disputes |
| Evidence-based monitoring | Agent activity + screenshot policy |
| Collaboration | Channels, voice (LiveKit), meetings, wiki |
| SaaS governance | Plans, Stripe billing, quotas, platform ops |
| Security | JWT planes, MFA, SSO/SCIM (enterprise), audit logs |

## 1.6 Supported Platforms

| Platform | Support basis |
|----------|---------------|
| Web browser (Customer Workspace Portal) | Documented React SPA (Vite); source not in this repo |
| Web browser (Platform Admin Portal) | Documented SPA; source removed from repo |
| Mobile (Flutter) | Documented in `docs/flutter-mobile/` — **Requires Developer Confirmation** for shipped builds |
| Desktop monitoring agent | Documented agent APIs and Flutter agent integration notes |

## 1.7 Technology Stack

| Layer | Technology (verified in repo) |
|-------|-------------------------------|
| API | NestJS 11 monorepo, versioned HTTP `/v1` |
| Inter-service messaging | NATS |
| Realtime | Socket.IO (`ws-gateway`) |
| Databases | PostgreSQL 16, one database per microservice, TypeORM |
| Cache / sessions | Redis |
| Object storage | MinIO / S3 |
| Voice / video | LiveKit |
| Payments | Stripe |
| Search (production) | Meilisearch |
| Email | SMTP / Nodemailer (MailHog in local/dev patterns) |
| Auth extras | JWT (asymmetric keys), MFA (AES-256-GCM encrypted secrets), SAML SSO, SCIM, OAuth clients, org API keys |

---

# 2. System Requirements

## 2.1 Operating Systems

| Client | Requirement |
|--------|-------------|
| Web portal | Any OS that runs a supported browser |
| Desktop agent | **Requires Developer Confirmation** for exact OS matrix (agent download/install APIs exist; OS packaging not fully specified in backend source) |
| Server (self-host / production) | Ubuntu documented for single-server Docker Compose (`docs/deployment/ubuntu-production.md`) |

## 2.2 Browser Support

**Requires Developer Confirmation** for an official browser matrix. Frontend handoffs assume modern evergreen browsers with:

- JavaScript enabled
- Cookie / local storage available for token persistence (client-implemented)
- WebSocket support for Socket.IO
- WebRTC capability for LiveKit voice/video

## 2.3 Mobile Support

Mobile application routes and modules are specified in `docs/flutter-mobile/`. Entitlement `core.mobile` exists in `FeatureKey`. Shipped store versions and device OS versions: **Requires Developer Confirmation.**

## 2.4 Internet Requirements

- HTTPS access to the API gateway (production)
- WebSocket connectivity to `ws-gateway`
- For meetings/voice: connectivity to LiveKit signaling and UDP media ports
- For monitoring: agent must reach gateway and object storage endpoints

## 2.5 Screen Resolution

No hard-coded minimum resolution is enforced by the backend. Recommended desktop viewport for admin dashboards: **Requires Developer Confirmation** (typically 1280×720 or higher for SPA layouts).

## 2.6 Permissions Required

| Context | Permission |
|---------|------------|
| Browser | Camera/microphone for LiveKit meetings and voice (user-granted) |
| Desktop agent | OS accessibility / screen capture permissions as required by the agent client — **Requires Developer Confirmation** for OS-specific prompts |
| Organization admin | Role `org_admin` plus relevant entitlements for billing, SSO, compliance |

## 2.7 Hardware Requirements

| Role | Guidance |
|------|----------|
| End-user workstation | Modern CPU/RAM sufficient for browser + optional desktop agent |
| Meeting participants | Microphone; camera optional |
| Server | Per deployment guide — Docker host with PostgreSQL instances, Redis, NATS, MinIO, LiveKit |

---

# 3. System Architecture Overview

## 3.1 High-Level Architecture

```mermaid
flowchart LR
  User[Browser / Mobile / Agent]
  GW[API Gateway :3000]
  WS[WS Gateway Socket.IO]
  NATS[NATS]
  SVCS[Domain Microservices]
  PG[(PostgreSQL per service)]
  Redis[(Redis)]
  S3[(MinIO / S3)]
  LK[LiveKit]
  Stripe[Stripe]
  MS[Meilisearch]

  User --> GW
  User --> WS
  GW --> NATS
  WS --> NATS
  NATS --> SVCS
  SVCS --> PG
  SVCS --> Redis
  SVCS --> S3
  SVCS --> LK
  GW --> Stripe
  GW --> MS
```

Clients call **only** the gateway and ws-gateway. Microservice ports are internal.

## 3.2 Frontend

Documented customer portal stack (handoff docs, not verified source in repo):

- React 19, TypeScript, Vite, Tailwind, Radix UI
- React Router, Axios, TanStack Query, Zustand
- Socket.IO client, LiveKit client
- i18n: English + Arabic (RTL) — per system overview doc

Platform admin portal: separate SPA, platform JWT storage.

## 3.3 Backend

Nineteen Nest applications under `apps/`:

| Application | Role |
|-------------|------|
| `gateway` | Public HTTP `/v1/*`, JWT guards, Swagger `/api/docs`, uploads |
| `ws-gateway` | Socket.IO realtime events |
| `auth-svc` | Login, MFA, tokens, SSO/SCIM-related auth entities, API keys, OAuth |
| `user-svc` | Organizations, users, teams |
| `project-svc` | Projects, boards, sprints, workflows, automations |
| `task-svc` | Issues/tasks, comments, attachments, worklogs |
| `time-svc` | Work sessions, breaks, leave, shifts, disputes |
| `admin-svc` | Monitoring policy, audit logs, agent versions, settings |
| `agent-svc` | Agent installations, activity |
| `screenshot-svc` | Screenshot metadata |
| `report-svc` | Productivity reports, exports, KPIs, views |
| `notif-svc` | In-app notifications, email templates, webhooks |
| `comm-svc` | Channels, messages, voice rooms |
| `notion-svc` | Wiki pages/blocks/shares |
| `meeting-svc` | Meetings + LiveKit tokens |
| `billing-svc` | Plans, Stripe, entitlements, quotas |
| `platform-svc` | Platform operators, tenant provision, platform audit |
| `support-svc` | Support tickets |
| `compliance-svc` | GDPR export/delete jobs |

## 3.4 Database

PostgreSQL with **database-per-service**. Cross-service references use UUIDs without cross-database foreign keys. See [DATABASE_OVERVIEW.md](./DATABASE_OVERVIEW.md).

## 3.5 Authentication

Two JWT audiences:

```mermaid
flowchart TB
  subgraph WorkspacePlane
    WU[Org users]
    WJ[JWT aud workspace]
    WA["/v1/* APIs"]
  end
  subgraph PlatformPlane
    PU[Platform operators]
    PJ[JWT aud platform]
    PA["/v1/platform/* APIs"]
  end
  WU --> WJ --> WA
  PU --> PJ --> PA
```

Cross-plane tokens are rejected (workspace token on platform routes → 401, and vice versa).

## 3.6 API Communication

- REST over HTTPS to gateway
- Standard success envelope: `{ success, data, meta?, requestId }`
- Standard error envelope: `{ success: false, error: { code, message, request_id } }`
- Service-to-service: NATS request/response and events

## 3.7 Storage

Screenshots, attachments, and GDPR export artifacts use MinIO/S3 with signed URL patterns.

## 3.8 External Services and Integrations

| Service | Purpose |
|---------|---------|
| Stripe | Checkout, customer portal, subscriptions |
| LiveKit | Voice rooms and video meetings |
| SMTP | Transactional email |
| Meilisearch | Global search indexing (production compose) |
| SAML IdP | Enterprise SSO |
| SCIM 2.0 | User provisioning (`/v1/scim/v2/*`) |
| Org webhooks | HMAC-signed outbound POSTs |
| OAuth / API keys | Integration access patterns |

---

# 4. Installation

Installation of the **backend** is applicable to operators and self-hosters. End users typically access a hosted SaaS URL and do not install the monorepo.

Full steps: [INSTALLATION_GUIDE.md](./INSTALLATION_GUIDE.md).

### Quick local start (from `README.md`)

1. `pnpm install`
2. `cp .env.example .env`
3. `docker compose up -d`
4. `pnpm start:all`
5. `pnpm migrate:all`

Swagger UI (when gateway is running): `/api/docs`.

---

# 5. Login

## 5.1 Authentication Process

```mermaid
flowchart TD
  A[Enter email and password] --> B{Valid credentials?}
  B -->|No| C[UNAUTHORIZED / lockout]
  B -->|Yes| D{MFA enabled?}
  D -->|Yes| E[mfa_required + mfa_token]
  E --> F[Submit MFA code]
  D -->|No| G{How many orgs?}
  F --> G
  G -->|0| H[NO_ORG_ACCESS]
  G -->|1| I[Issue access + refresh tokens]
  G -->|2+| J[org_selection_required]
  J --> K[Select organization]
  K --> I
  I --> L[Redirect to workspace by role]
```

### Hosts (SaaS multi-org model)

| Host pattern | Behavior |
|--------------|----------|
| `login.taskio.digital` | Central login / org picker |
| `{slug}.taskio.digital` | Tenant workspace; may auto-scope org |
| `portal.taskio.digital` | Signup / marketing entry |
| `admin.taskio.digital` | Platform admin portal |

Non-tenant reserved subdomains include: `login`, `portal`, `api`, `ws`, `rtc`, `app`, `admin`.

## 5.2 Login Screen

[Insert Screenshot Here — Login Screen]

**Expected content (from API/auth docs):**

- Email field
- Password field
- Submit / Sign in control
- Link to forgot password
- Optional link to signup / pricing

**API:** `POST /v1/auth/login`  
**Body:** `email`, `password`, optional `orgId`, `workspaceSlug`, `device_info`

**Possible responses:**

| Outcome | `data` shape |
|---------|----------------|
| Success | `access_token`, `refresh_token`, `orgId`, `slug`, `role`, `workspaceUrl` |
| MFA | `status: "mfa_required"`, `mfa_token` |
| Multi-org | `status: "org_selection_required"`, `login_session`, `memberships[]` |

### Post-login routing (documented)

| Role | Landing path |
|------|--------------|
| `employee` | `/employee/dashboard` |
| `manager` / `org_admin` | `/admin/dashboard` |

## 5.3 Organization Selection

[Insert Screenshot Here — Organization Picker]

When multiple memberships exist, the user selects an organization.  
**API:** `POST /v1/auth/login/select-org` with `login_session` (≈5 minute TTL) and `orgId`.

While authenticated, users may list memberships (`GET /v1/auth/memberships`) and switch org (`POST /v1/auth/switch-org`).

## 5.4 Forgot Password / Reset

[Insert Screenshot Here — Forgot Password]

1. User submits email → `POST /v1/auth/forgot-password` (enumeration-safe success message).
2. Email contains reset link: `{RESET_PASSWORD_BASE_URL}/reset?token=…` (token validity context: 60 minutes in auth-svc email emit).
3. User sets new password → `POST /v1/auth/reset-password` with `token`, `password` (min length 8 at gateway).
4. All refresh tokens for the user are revoked.

## 5.5 Invite Acceptance

[Insert Screenshot Here — Accept Invitation]

**API:** `POST /v1/auth/invite/accept`  
**Fields:** `token`, `password` (min 8), `firstName`, `lastName`  
**Result:** Account activated for org; **no JWTs returned** — user must log in.

SPA path documented: `{PUBLIC_APP_URL}/invite?token=…` (also `/invite/accept` in workspace portal handoff).

## 5.6 MFA

| Step | API |
|------|-----|
| Setup | `POST /v1/auth/mfa/setup` → secret / QR / backup codes |
| Verify enable | `POST /v1/auth/mfa/verify` with 6-digit `code` |
| Disable | `POST /v1/auth/mfa/disable` |
| Login challenge | `POST /v1/auth/mfa/challenge` with `mfa_token`, `code` |
| Send OTP | `POST /v1/auth/mfa/send-otp` |

Entitlement: `security.mfa` (plan-gated).

## 5.7 Session Handling

| Action | API |
|--------|-----|
| Refresh tokens | `POST /v1/auth/refresh` `{ refresh_token }` |
| Logout current | `POST /v1/auth/logout` |
| Logout all | `POST /v1/auth/logout-all` |
| List sessions | `GET /v1/auth/sessions` |
| Revoke others | `POST /v1/auth/sessions/revoke-others` |
| Revoke one | `DELETE /v1/auth/sessions/:sessionId` |

Session list fields include: `id`, `ipAddress`, `userAgent`, `createdAt`, `expiresAt`, `isCurrent`.

## 5.8 Logout

User invokes logout; client clears stored tokens; server revokes the current session (or all sessions if logout-all is used).

[Insert Screenshot Here — Logout / Session Settings]

## 5.9 Security Notes (Login)

- Passwords hashed with **bcrypt** (cost factor 12)
- Gateway enforces **minimum password length 8**
- Progressive delay after failed attempts; **10 failures → 30-minute lock**
- Account statuses such as suspended return `ACCOUNT_SUSPENDED`
- MFA secrets encrypted with AES-256-GCM (`MFA_ENCRYPTION_KEY`)

---

# 6. Dashboard

## 6.1 Employee Dashboard

**Route (documented):** `/employee/dashboard`  
**API:** `GET /v1/dashboard/employee?timezone=`

[Insert Screenshot Here — Employee Dashboard]

### Visible elements (from employee dashboard portal docs)

| Element | Purpose |
|---------|---------|
| Today productivity gauge | Summary of today’s productivity indicators |
| 7-day productivity chart | Recent trend |
| Tasks completed today | Task completion count |
| Optional cards | Tasks, deadlines, notifications — **Requires Developer Confirmation** for exact layout |
| Check-in widget | May appear on shell/home for attendance entitlement |

### Buttons / actions

| Action | Behavior |
|--------|----------|
| Navigate to tasks | Opens task list/detail |
| Navigate to time | Opens work session / history |
| Open notifications | Opens notification feed |
| Check in / Check out | Starts or ends work session (Time API) |

## 6.2 Manager / Admin Dashboard (Live Team)

**Roles:** `manager`, `org_admin`  
**APIs:** `GET /v1/reports/manager-dashboard?teamId=`, `GET /v1/teams`  
**Realtime:** Socket.IO events such as `employee:status`, `employee:checkin`, `employee:checkout`, `kpi:alert`  
**Fallback:** Poll approximately every 30 seconds if WebSocket unavailable

[Insert Screenshot Here — Live Team Dashboard]

| Element | Purpose |
|---------|---------|
| Team filter | Restrict live view to a team |
| Live employee grid | Presence / status of team members |
| KPI alerts | Threshold breach notifications |
| Quick links | Users, projects, reports, monitoring — **Requires Developer Confirmation** for exact nav chips |

Entitlement commonly associated: `reports.productivity`.

## 6.3 Platform Admin Dashboard

See [ADMIN_GUIDE.md](./ADMIN_GUIDE.md). Widgets use `GET /v1/platform/stats` and `GET /v1/platform/analytics`.

---

# 7. Complete Feature Documentation

## 7.1 Authentication & Profile

**Purpose:** Register organizations, authenticate users, manage MFA, sessions, and profile.

| Capability | Notes |
|------------|-------|
| Register | `POST /v1/auth/register` — creates org + first admin user |
| Login / refresh / logout | Section 5 |
| Profile | `GET/PATCH /v1/auth/me` |
| Avatar | `POST/GET/DELETE /v1/auth/me/avatar` — PNG/JPEG max 5MB |
| Change password | `POST /v1/auth/change-password` |

**Profile fields (patchable):** `email`, `firstName`, `lastName`, `department`, `jobTitle`, `phone`, `timezone`, `avatarUrl`

---

## 7.2 User Management

**Purpose:** Maintain the organization directory and invitations.

**Screens (documented):** `/admin/users`

[Insert Screenshot Here — User Directory]

| Action | Who | API |
|--------|-----|-----|
| List / search users | manager+ | `GET /v1/users` (`search`, `role`, `status`, `teamId`, pagination) |
| Invite | manager+ | `POST /v1/users/invite` `{ email, role, firstName?, lastName? }` |
| Resend invite | manager+ | `POST /v1/users/:id/invite-resend` (status `invited` only) |
| Cancel pending invite | manager+ | `DELETE /v1/users/:id/pending-invite` |
| Update user | manager+ | `PATCH /v1/users/:id` |
| Deactivate | org_admin (handoff) | deactivate / status update endpoints |

**User statuses:** `active`, `inactive`, `invited`, `suspended`  
**Org roles assignable:** `org_admin`, `manager`, `employee` (`super_admin` deprecated on customer plane)

---

## 7.3 Teams

**Purpose:** Group users for projects, channels, and reporting.

**Screens:** `/admin/teams`

| Action | API |
|--------|-----|
| Create team | `POST /v1/teams` `{ name, description? }` |
| Update | `PATCH /v1/teams/:id` |
| Add member | `POST /v1/teams/:id/members` `{ userId, role? }` |
| Remove member | `DELETE /v1/teams/:id/members/:userId` |

---

## 7.4 Projects

**Purpose:** Organize delivery work with members, boards, and optional scrum/automation features.

**Screens:** `/admin/projects`, `/projects/:id`, board, backlog, sprints, settings  
**Entitlement:** `core.pm` (sprints: `pm.scrum`; epics: `pm.epics`)

[Insert Screenshot Here — Project List]

| Action | Typical roles | API family |
|--------|---------------|------------|
| Create project | manager / org_admin | `POST /v1/projects` |
| List / search | members (scoped) | `GET /v1/projects` |
| Overview / stats | members | `GET /v1/projects/:id/overview`, `/stats` |
| Update / ownership | manager+ | `PATCH /v1/projects/:id`, ownership endpoints |
| Archive / delete | org_admin (delete) | archive/delete endpoints |
| Members | project admin | members CRUD |
| Kanban columns | project manager+ | columns CRUD / reorder |
| Sprints / fields / automations / versions | manager+ with entitlements | handoff-documented routes |

**Project membership roles (permission matrix):** `admin`, `manager`, `developer`, `viewer` (legacy: `owner`, `contributor`)

---

## 7.5 Tasks / Issues

**Purpose:** Create, assign, transition, comment on, and track work items.

**Screens:** `/employee/tasks`, `/employee/tasks/:id`, project board  
**Entitlement:** `core.pm`

[Insert Screenshot Here — Kanban Board]

| Action | Capability / notes |
|--------|--------------------|
| Create task | `issue:create` |
| Edit own / any | `issue:edit_own` / `issue:edit_any` |
| Transition status | `issue:transition` (workflow graph) |
| Reorder on board | `issue:reorder` |
| Comment | `comment:add` (including viewers) |
| Log time / task timer | `time:log` + Time API timers |
| Dependencies / attachments | Supported via task APIs |

**APIs (core):** `GET/POST /v1/tasks`, `GET /v1/tasks/:id`, `PATCH` updates, status/reorder, comments, dependencies, attachments.

---

## 7.6 Time & Attendance

**Purpose:** Record daily presence and optional HR workflows.

**Entitlements:** `hr.attendance`, `hr.leave`, `hr.shifts`, `hr.disputes`

[Insert Screenshot Here — Work Session]

| Feature | APIs (gateway) | Roles |
|---------|----------------|-------|
| Check-in / check-out | `POST /v1/time/checkin`, `/checkout` | all entitled |
| Breaks | `POST /v1/time/break/start`, `/break/end` (path aliases exist in docs — **Requires Developer Confirmation** for preferred client path) | all |
| Sessions / today / timeline | `GET /v1/time/sessions`, `/summary/today`, `/timeline` | all |
| Task timer | `POST /v1/time/task/:taskId/{start\|pause\|resume\|stop}` | all |
| Leave | leave request/approve APIs | employee submit; manager+ approve |
| Shifts / holidays | shift & holiday APIs | manager+ |
| Disputes | dispute create/resolve | employee submit; manager+ resolve |
| Session correction | `PATCH /v1/time/sessions/correct` | privileged |

**Break types documented:** `short_break`, `lunch_break`, `other`

---

## 7.7 Desktop Agent & Activity Monitoring

**Purpose:** Register a desktop agent, heartbeat, and upload activity for productivity analysis.

**Entitlement:** `monitor.agent`

| Action | API |
|--------|-----|
| Register agent | `POST /v1/agent/register` |
| Get config | `GET /v1/agent/config` |
| Session sync | `POST /v1/agent/session/sync` |
| Activity batch | `POST /v1/agent/activity/batch` |
| Heartbeat | `POST /v1/agent/heartbeat` |
| Activity views | `GET /v1/activity/...` (self and manager views) |
| App classifications | `/v1/app-classifications` |

[Insert Screenshot Here — Activity Monitor]

---

## 7.8 Screenshots

**Purpose:** Policy-controlled screen capture during work sessions for audit/review.

**Entitlement:** `monitor.screenshots`

| Action | API |
|--------|-----|
| Upload | `POST /v1/screenshots/upload` |
| List / get / thumbnail | `GET /v1/screenshots`, `/:id`, `/:id/thumbnail` |
| Delete | `DELETE /v1/screenshots/:id` |
| Policy | `GET/PATCH` monitoring policy under `/v1/admin` or `/v1/monitoring` |
| Employee policy view | `GET /v1/monitoring/policy/me` |

**Screens:** `/admin/monitoring/screenshots`, `/admin/settings/monitoring`, optional employee privacy/gallery views (policy-gated).

[Insert Screenshot Here — Screenshot Gallery]

---

## 7.9 Reports & Analytics

See [Section 13](#13-reports).

---

## 7.10 Notifications & Webhooks

See [Section 12](#12-notifications).

---

## 7.11 Communication (Chat & Voice)

**Purpose:** Organization channels, DMs, messaging features, and LiveKit voice rooms.

**Entitlements:** `core.chat`, `collab.voice`  
**Screens:** `/channels`, `/channels/:id` (also listed under `/employee/channels` / communication in older docs)

[Insert Screenshot Here — Channel View]

| Action | Notes |
|--------|-------|
| Browse channels | Auto `#general` / `#announcements` / team channels documented |
| Send / edit / delete messages | Own messages; elevated roles for pins/announcements |
| Reactions, threads, pins | Supported in communication APIs |
| File upload/download | Message attachments |
| Voice join/leave | LiveKit via voice APIs; persistent voice bar UX documented |

Realtime Socket.IO events include channel join/leave and message/voice events.

---

## 7.12 Meetings

**Purpose:** Schedule and join LiveKit-backed video meetings with internal and external participants.

**Entitlement:** `collab.meetings`  
**Screens:** `/meetings`, `/meetings/new`, `/meetings/:id`, public join route

[Insert Screenshot Here — Meetings List]

| Action | Who |
|--------|-----|
| Create meeting | Any org member (entitled) |
| List | Host or invitee |
| Update / cancel / end / regenerate passcode / manage participants | Host |
| Guest join | Public join token (+ optional passcode) |

**APIs:** `/v1/meetings/*`, `/v1/public/meetings/:joinToken/*`  
Public route naming differs across docs (`/meet/join/:joinToken` vs `/join/:code`) — **Requires Developer Confirmation.**

---

## 7.13 Notion / Wiki Workspace

**Purpose:** Hierarchical pages with block content, collaborators, comments, and public share links.

**Entitlement:** `workspace.notion`  
**Screens:** `/notion`, `/notion/pages/:pageId`, public share route

[Insert Screenshot Here — Wiki Page Editor]

| Action | Who |
|--------|-----|
| Create/edit pages & blocks | Owner / collaborators with edit |
| Comments | Collaborators with comment/edit |
| Manage collaborators & share links | Page owner |
| Public view | Anyone with share token |

**APIs:** `/v1/notion/pages/*`, `/v1/public/notion/pages/:shareToken`

---

## 7.14 Billing & Subscriptions

**Purpose:** Plan selection, Stripe checkout, subscription and seat management, entitlement refresh.

**Screens:** `/pricing`, `/signup`, `/admin/settings/billing`, success/cancel return URLs  
**Role:** Billing management is **`org_admin` only**

| Action | API |
|--------|-----|
| List plans | `GET /v1/billing/plans` (public) |
| Validate offer/coupon | `POST /v1/billing/offers/validate` |
| Subscription / usage / invoices | `GET /v1/billing/subscription`, `/usage`, `/invoices` |
| Checkout | `POST /v1/billing/checkout` → Stripe redirect |
| Customer portal | `POST /v1/billing/portal` |

JWT claims include `orgPlan`, `subscriptionStatus`, and `entitlements[]`. Trial days configurable (`BILLING_TRIAL_DAYS`, default 14 in env example).

---

## 7.15 Organization Administration

**Purpose:** Monitoring policy, audit logs, agent installations, policy acknowledgements.

**APIs under `/v1/admin`:** policy get/patch, acknowledgements, audit logs, agent list/deregister  
**Entitlements:** `monitor.screenshots`, `security.audit` (as applicable)

[Insert Screenshot Here — Monitoring Policy Settings]

---

## 7.16 Support

**Purpose:** Customer support tickets and threaded messages; platform operators handle cross-tenant queue.

**Screens:** `/support`, `/support/new`, `/support/:id`

| Plane | APIs |
|-------|------|
| Customer | `/v1/support/tickets` |
| Platform | `/v1/platform/support/tickets` |

Who may create/reply vs close: sources conflict (all roles vs org_admin-only for create) — **Requires Developer Confirmation.**

---

## 7.17 Compliance (GDPR)

**Purpose:** Organization data export and deletion jobs; platform approval for high-risk deletions.

**Screens:** `/admin/settings/compliance`  
**Role:** `org_admin` for customer requests; `platform_admin` for deletion approval

| Action | API (api-reference naming) |
|--------|----------------------------|
| Export | `POST /v1/compliance/gdpr/export` |
| Delete | `POST /v1/compliance/gdpr/delete` with `confirm: true` |
| Platform approve | `POST /v1/platform/compliance/deletion-requests/:jobId/approve` |

Exact poll-vs-email UX for export completion: **Requires Developer Confirmation.**

---

## 7.18 Enterprise Security Integrations

| Feature | Entitlement / path |
|---------|-------------------|
| SSO | `security.sso` — SSO login routes under auth |
| SCIM | `/v1/scim/v2/*` |
| API / OAuth integrations | `integrations.api` — `/v1/integrations/*`, `/v1/oauth/*` |
| Webhooks | `integrations.webhooks` |

---

## 7.19 Global Search

**API:** `/v1/search/*` (Meilisearch-backed in production configurations)

Exact indexed entity types and UI screen: **Requires Developer Confirmation** beyond gateway controller presence.

---

## 7.20 Saved Views & Dashboard Widgets

**APIs:** `/v1/views`, `/v1/dashboards`  
Used for personalized PM/report layouts when entitled (`core.pm` / reporting features per handoff).

---

## 7.21 Insights

**API:** `/v1/insights/*` (e.g., execution score, standup summary in handoffs)  
Role: manager+; entitlement `reports.productivity`.

---

# 8. Screen Documentation

> Screens below are the **documented** customer workspace routes. Pixel layout, exact button labels, and empty-state copy require confirmation against the live SPA.

## 8.1 Public / Auth Screens

| Screen | Path | Purpose |
|--------|------|---------|
| Login | `/login` | Authenticate |
| MFA challenge | `/mfa` | Second factor |
| Invite accept | `/invite` or `/invite/accept` | Complete invitation |
| Pricing | `/pricing` | View plans |
| Signup | `/signup` | Register org / trial |
| Meeting join (public) | `/meet/:token` or `/meet/join/:joinToken` | Guest join |
| Agent downloads | `/agentbuild/*` | Desktop agent bundles |

For each auth screen: include loading spinner on submit, validation errors under fields, and server error toasts — **Requires Developer Confirmation** for exact strings.

[Insert Screenshot Here — each auth screen]

## 8.2 Employee Screens

| Screen | Path | Layout / actions (documented) |
|--------|------|-------------------------------|
| Dashboard | `/employee/dashboard` | Productivity widgets; navigation to work modules |
| Tasks | `/employee/tasks` | List/board access to assigned work |
| Task detail | `/employee/tasks/:id` | Fields, comments, timer controls |
| Time | `/employee/time` | Check-in/out, breaks, history |
| My reports | `/employee/reports/my` | Personal productivity |
| Meetings | `/employee/meetings` | Schedule/join |
| Channels | `/employee/channels` | Chat |
| Notion | `/employee/notion` | Wiki |
| Notifications | `/employee/notifications` | Feed |
| Profile settings | `/employee/settings/profile` | Profile, password, sessions, avatar |

[Insert Screenshot Here — Employee shell navigation]

## 8.3 Admin / Manager Screens

| Screen | Path | Notes |
|--------|------|-------|
| Admin dashboard | `/admin/dashboard` | Live team / org oversight |
| Users | `/admin/users` | Directory & invites |
| Teams | `/admin/teams` | Team CRUD |
| Projects | `/admin/projects` | Project list & create |
| Reports | `/admin/reports` | Team/org analytics |
| Monitoring | `/admin/monitoring` | Activity & screenshots |
| Time approvals | `/admin/time/approvals` | Leave/disputes — **Requires Developer Confirmation** for exact sub-routes |
| Settings | `/admin/settings` | Org settings hub |
| Billing | `/admin/settings/billing` | org_admin |
| Security | `/admin/settings/security` | SSO, API keys, SCIM — org_admin |
| Compliance | `/admin/settings/compliance` | GDPR — org_admin |
| Support | `/admin/support` | Tickets |

### Common UI states (apply to list/detail screens)

| State | Expected behavior |
|-------|-------------------|
| Loading | Skeleton or spinner while queries run |
| Empty | Message when no records; CTA where applicable |
| Error | Error banner/toast with recoverable action |
| Success | Toast after create/update/delete |
| Forbidden | Hidden nav or 403 page when role/entitlement insufficient |

[Insert Screenshot Here — Admin shell]

## 8.4 Dialogs and Popups (documented patterns)

| Dialog | Context |
|--------|---------|
| Invite user | Users module |
| Confirm archive/delete | Projects / tasks |
| MFA setup QR | Security settings |
| Meeting invite / passcode | Meetings |
| Webhook create/test | Admin webhooks |
| Stripe redirect confirmation | Billing checkout |
| GDPR delete confirmation | Compliance (`confirm: true`) |

Exact modal components: **Requires Developer Confirmation.**

---

# 9. Forms

## 9.1 Organization Registration

| Field | Type | Required | Validation | Example | Default |
|-------|------|----------|------------|---------|---------|
| orgName | string | Yes | Non-empty string | `Acme Corp` | — |
| email | string | Yes | Email format | `admin@acme.com` | — |
| password | string | Yes | Min length 8 | `••••••••` | — |
| firstName | string | Yes | String | `Ada` | — |
| lastName | string | Yes | String | `Lovelace` | — |
| timezone | string | No | Timezone id | `Africa/Cairo` | Server/org default |

**Business rules:** Creates organization and first user; email must not already be registered (`VALIDATION_ERROR`).

## 9.2 Login

| Field | Type | Required | Validation |
|-------|------|----------|------------|
| email | string | Yes | Email |
| password | string | Yes | Min length 8 (gateway) |
| orgId | uuid | No | Used when multi-org or known tenant |
| workspaceSlug | string | No | May be injected from subdomain |

## 9.3 Accept Invite

| Field | Required | Validation |
|-------|----------|------------|
| token | Yes | Invitation token |
| password | Yes | Min 8 |
| firstName | Yes | String |
| lastName | Yes | String |

## 9.4 Invite User

| Field | Required | Notes |
|-------|----------|-------|
| email | Yes | Invitee email |
| role | Yes | `org_admin` \| `manager` \| `employee` |
| firstName | No | |
| lastName | No | |

## 9.5 Change Password

| Field | Required | Notes |
|-------|----------|-------|
| currentPassword | Yes | Min 8 |
| newPassword | Yes | Min 8; wrong current → `UNAUTHORIZED` |

## 9.6 MFA Verify / Challenge

| Field | Required | Validation |
|-------|----------|------------|
| code | Yes | Length exactly 6 |
| mfa_token | Yes (challenge) | From login MFA response |
| orgId / workspaceSlug | No | Challenge scoping |

## 9.7 Create Project (typical)

Fields accepted by project create APIs include name and membership-related inputs (teams, members, manager, color, hours per handoffs). Exact required set: confirm against `POST /v1/projects` DTO — **Requires Developer Confirmation** for every optional marketing field.

## 9.8 Create Task (typical)

Documented attributes include title/summary, project, assignee, priority, due date, status. Capability checks apply after authentication.

## 9.9 Work Session / Break

| Action | Notable fields |
|--------|----------------|
| Check-in | May include location/device metadata — **Requires Developer Confirmation** |
| Start break | Break type: `short_break`, `lunch_break`, `other` |

## 9.10 Meeting Create

Documented fields include title, schedule times, participants, optional passcode, reminder. Host-only mutation after create.

## 9.11 Webhook Create

| Field | Required | Description |
|-------|----------|-------------|
| name | Yes | Label |
| url | Yes | HTTPS endpoint |
| secret | Yes | HMAC shared secret (stored encrypted) |
| events | Yes | e.g. `task_created`, `task_updated`, `task_completed`, `report_ready`, `kpi_breach`, `test` |

## 9.12 Support Ticket

Subject, description, status filters — exact DTO fields: **Requires Developer Confirmation** against support controller DTOs.

## 9.13 Billing Checkout

Plan selection, seats, coupon/offer validation, billing interval — then Stripe-hosted checkout.

---

# 10. Workflows

## 10.1 New Organization Onboarding

**Purpose:** Create a tenant and first administrator.

**Steps:**

1. User opens signup / register.
2. Submits organization and admin details.
3. System creates org + user (or platform provisions tenant).
4. Admin configures policies, invites users, and completes billing if required.

```mermaid
flowchart LR
  A[Register] --> B[Org + Admin created]
  B --> C[Invite members]
  C --> D[Configure policies]
  D --> E[Optional Stripe checkout]
```

**Expected result:** Active organization with at least one `org_admin`.

## 10.2 Login (including MFA and multi-org)

See Section 5 diagram.  
**Expected result:** Workspace JWT with `org`, `role`, `entitlements`.

## 10.3 Invite and Activate User

1. Manager/admin invites user by email and role.
2. Invite email sent (`user.invited` → notif-svc).
3. User opens invite link and sets password + name.
4. User logs in and lands in workspace.

## 10.4 Daily Employee Work Cycle

1. Login.
2. Check in (`hr.attendance`).
3. Work on tasks; optional task timers; optional agent monitoring.
4. Start/end breaks.
5. Check out.
6. System updates attendance and productivity indicators.

```mermaid
flowchart TD
  A[Check in] --> B[Work / tasks]
  B --> C{Break?}
  C -->|Yes| D[Start break]
  D --> E[End break]
  E --> B
  C -->|No| F[Check out]
  B --> F
```

## 10.5 Project Delivery Cycle

1. Manager creates project and board columns.
2. Tasks created and assigned.
3. Team transitions tasks per workflow.
4. Comments/dependencies resolve blockers.
5. Manager reviews dashboards/reports.

## 10.6 Leave Request

1. Employee submits leave.
2. Managers/admins notified.
3. Manager approves or rejects.
4. Employee notified of decision.

## 10.7 Attendance Dispute

1. Employee submits dispute.
2. Managers notified.
3. Manager resolves.
4. Attendance/reporting updated per resolution.

## 10.8 Screenshot / Monitoring Review

1. Policy enables capture during sessions.
2. Agent uploads screenshots/activity.
3. Authorized managers/admins review gallery and activity.
4. Insights inform coaching/compliance.

## 10.9 Report Export

1. User requests export (PDF/CSV) with period filters.
2. Job runs asynchronously.
3. `report.export_ready` triggers notification (and optional webhook).
4. User downloads export.

## 10.10 Meeting Join

1. Host creates meeting and invites participants.
2. Authenticated users join via meetings UI.
3. Guests open public join URL, enter name/email/passcode as required.
4. LiveKit tokens issued; host may end meeting.

## 10.11 Billing Checkout

1. `org_admin` selects plan and validates coupon if any.
2. Checkout session created; browser redirects to Stripe.
3. On success, subscription and entitlements update; client refreshes tokens.

## 10.12 GDPR Export / Delete

1. `org_admin` requests export or delete.
2. Compliance job created; export artifact stored for download.
3. Delete may require platform operator approval.
4. Job completes or is blocked (e.g., legal hold) — **Requires Developer Confirmation** for all block reasons.

---

# 11. User Roles & Permissions

## 11.1 Organization Roles (Workspace JWT)

| Role | Hierarchy | Access summary |
|------|-----------|----------------|
| `org_admin` | 3 | Full admin UI including billing, security, compliance, audit |
| `manager` | 2 | Admin UI without billing; team oversight, invites, reports |
| `employee` | 1 | Employee UI only |
| `super_admin` | deprecated | Do not use on customer plane |

### Feature access matrix (organization)

| Feature area | employee | manager | org_admin |
|--------------|:--------:|:-------:|:---------:|
| My tasks / Kanban | ✓ | ✓ | ✓ |
| My time / check-in | ✓ | ✓ | ✓ |
| Team live dashboard | — | ✓ | ✓ |
| User & team management | — | ✓ | ✓ |
| Team productivity reports | — | ✓ | ✓ |
| Org reports & thresholds | — | partial | ✓ |
| Monitoring policy | — | — / see note | ✓ |
| Billing & subscription | — | — | ✓ |
| GDPR export/delete | — | — | ✓ |
| SSO / SCIM / API keys | — | — | ✓ |
| Audit logs | — | — | ✓ |
| Support tickets | ✓* | ✓* | ✓* |

\* Support create/reply permissions: **Requires Developer Confirmation** (docs conflict).  
\* Monitoring policy PATCH: some docs allow manager+; admin API doc emphasizes org_admin — **Requires Developer Confirmation.**

## 11.2 Project Membership Capabilities

| Capability | Viewer | Developer | Proj. manager | Proj. admin | Org admin |
|------------|:------:|:---------:|:-------------:|:-----------:|:---------:|
| `issue:create` | — | ✓ | ✓ | ✓ | ✓ |
| `issue:edit_own` | — | ✓ | ✓ | ✓ | ✓ |
| `issue:edit_any` | — | — | ✓ | ✓ | ✓ |
| `issue:delete_own` | — | ✓ | ✓ | ✓ | ✓ |
| `issue:delete_any` | — | — | ✓ | ✓ | ✓ |
| `issue:transition` | — | ✓ | ✓ | ✓ | ✓ |
| `issue:reorder` | — | ✓ | ✓ | ✓ | ✓ |
| `comment:add` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `time:log` | — | ✓ | ✓ | ✓ | ✓ |
| Sprint/board/workflow/automation/members/export | — | — | ✓ | ✓ | ✓ |

**Resolution:** `org_admin` → project admin capabilities; org `manager` → project manager capabilities org-wide; others require `project_members` row.

## 11.3 Platform Operator Roles

| Role | Access |
|------|--------|
| `platform_admin` | Tenants, provision, plans, coupons, operators, compliance approvals, ops |
| `platform_support` | Read tenants/analytics, support queue, audit (no provision/plans/coupons/operators/compliance approvals) |

## 11.4 Entitlement Feature Keys

| Key | Product area |
|-----|--------------|
| `core.pm` | Projects & tasks |
| `core.chat` | Channels |
| `core.mobile` | Mobile access |
| `pm.scrum` | Sprints |
| `pm.epics` | Epics |
| `hr.attendance` | Check-in/out |
| `hr.leave` | Leave |
| `hr.shifts` | Shifts |
| `hr.disputes` | Disputes |
| `monitor.agent` | Desktop agent |
| `monitor.screenshots` | Screenshots |
| `reports.productivity` | Productivity reports |
| `reports.exports` | Exports |
| `collab.voice` | Voice rooms |
| `collab.meetings` | Meetings |
| `workspace.notion` | Wiki |
| `security.mfa` | MFA |
| `security.sso` | SSO |
| `security.audit` | Audit viewer |
| `integrations.webhooks` | Webhooks |
| `integrations.api` | API integrations |

Blocked features return API error such as `FEATURE_NOT_AVAILABLE`.

---

# 12. Notifications

## 12.1 In-App Notifications

**APIs:** `GET /v1/notifications`, `GET /v1/notifications/unread-count`, mark read, mark all read, delete  
**UI:** Bell icon + `/notifications` (documented)

[Insert Screenshot Here — Notification Center]

## 12.2 Email Notifications

Sent by `notif-svc` (Handlebars + Nodemailer) when preferences allow. Triggers include invitations, deactivation, task assignment, leave/dispute flows, KPI alerts, export ready.

## 12.3 Push Notifications

Preference fields in docs mention push in some places and `inAppEnabled` in others — **Requires Developer Confirmation** whether mobile push is implemented end-to-end.

## 12.4 SMS

Not documented as a first-class channel in notification docs. Treat as **not implemented** unless confirmed.

## 12.5 System Alerts / KPI

`kpi.alert_triggered` creates in-app (and optional email) notifications and may fire webhooks (`kpi_breach`).

## 12.6 User Preferences

Channels: `emailEnabled`, `inAppEnabled`  
Types include: `taskAssigned`, `taskOverdue`, `kpiBreach`, `reportReady`, `dailySummary`, etc.

**APIs:** `GET/PATCH /v1/notifications/preferences`

## 12.7 Webhooks

Org-admin configuration under settings (entitlement `integrations.webhooks`). HMAC-SHA256 signature header `X-RWPTMS-Signature`. Events: `task_created`, `task_updated`, `task_completed`, `report_ready`, `kpi_breach`, `test`.

## 12.8 Validation and Error Messages

Client validation messages are SPA-defined. API validation uses `VALIDATION_ERROR` with human-readable `message`. Exact toast copy: **Requires Developer Confirmation.**

---

# 13. Reports

## 13.1 Available Reports

| Report | API examples | Audience |
|--------|--------------|----------|
| My productivity | `GET /v1/reports/me` | Employee+ |
| Task performance | `GET /v1/reports/tasks/performance` | Entitled users |
| User report | `GET /v1/reports/user/:userId` | manager+ |
| Team reports | `/team/:teamId`, `/productivity/team/all` | manager+ |
| Org reports | `GET /v1/reports/org` | org_admin |
| App usage | `GET /v1/reports/apps/:userId` | manager+ |
| Timeline | `GET /v1/reports/timeline/:userId` | manager+ |
| Comparison | `GET /v1/reports/comparison` | manager+ |
| Manager dashboard | `GET /v1/reports/manager-dashboard` | manager+ |
| Insights | `/v1/insights/*` | manager+ |

## 13.2 Filters

Period selectors documented: `today`, `this_week`, `this_month`, `custom` (date range). Team filters on manager views.

## 13.3 Export Options

`POST /v1/reports/export` (and related) with poll/download via `GET /v1/reports/export/:exportId`  
Formats: PDF / CSV (documented)  
Entitlement: `reports.exports`

## 13.4 Printing

Browser print of report pages: **Requires Developer Confirmation** (no dedicated print API found).

## 13.5 Charts and Statistics

Employee dashboard gauge/charts; team/org analytics; KPI thresholds CRUD for org_admin.

[Insert Screenshot Here — Reports Page]

---

# 14. Search & Filtering

| Capability | Implementation |
|------------|----------------|
| Global search | `/v1/search/*` (Meilisearch in prod) |
| Users filter | `search`, `role`, `status`, `teamId` + pagination |
| Projects filter | Active/archived and search (API) |
| Tasks search | Task list/search endpoints in handoffs |
| Channel message search | Communication message search APIs |
| Notifications | List with read/unread handling |
| Platform tenants | `search`, `isActive`, pagination |
| Sorting | Module-specific query params — confirm per endpoint |
| Pagination | Common `meta.page`, `meta.perPage`, `meta.total` pattern |

---

# 15. Settings

## 15.1 Profile Settings

| Setting | Effect |
|---------|--------|
| Name, email, phone, department, job title | Updates user profile |
| Timezone | Affects local time displays / dashboard timezone query |
| Avatar | Uploaded image (≤5MB PNG/JPEG) |
| Password | Change with current password |
| Sessions | View/revoke devices |
| MFA | Enable/disable second factor |

**Recommendation:** Enable MFA when entitlement `security.mfa` is available.

## 15.2 Notification Settings

Toggle email/in-app channels and event types. Defaults: **Requires Developer Confirmation** per type.

## 15.3 Organization Settings

| Setting | Who | Effect |
|---------|-----|--------|
| Org name, logo, timezone | org_admin | Branding and time context |
| Work start/end, work days | org_admin | Attendance expectations |
| Monitoring policy | org_admin (see note) | Screenshot interval, visibility, related flags |
| Webhooks | org_admin | Outbound integrations |
| Billing | org_admin | Plan and seats |
| Security (SSO/SCIM/API keys) | org_admin | Enterprise identity |
| Compliance | org_admin | GDPR jobs |

## 15.4 Monitoring Policy (conceptual)

Controls whether screenshots are enabled, capture intervals, and employee gallery visibility. Exact field list differs slightly across docs (`blurEnabled`, `consentText` in some handoffs) — **Requires Developer Confirmation** against `MonitoringPolicy` entity / admin DTO.

---

# 16. Error Handling

## 16.1 Validation Errors

HTTP 400-class with `error.code = VALIDATION_ERROR` and field messages from class-validator.

**Recovery:** Correct inputs and resubmit.

## 16.2 Server Errors

`INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`, provision failures such as `PROVISION_FAILED`.

**Recovery:** Retry; contact support if persistent; include `request_id`.

## 16.3 Network Errors

Client-side Axios/Socket failures when gateway or ws-gateway unreachable.

**Recovery:** Check connectivity; verify `VITE_API_BASE_URL` / `GATEWAY_URL`; retry.

## 16.4 Permission Errors

HTTP 403 with codes such as `FORBIDDEN`, capability denials, or entitlement `FEATURE_NOT_AVAILABLE`.

**Recovery:** Request role/plan upgrade; do not retry with same token expecting different authorization.

## 16.5 Authentication Errors

| Code / case | Meaning |
|-------------|---------|
| `UNAUTHORIZED` | Bad credentials, expired MFA/reset token, locked account messaging |
| `ACCOUNT_SUSPENDED` | Account not active |
| `NO_ORG_ACCESS` | No active organization memberships |
| `TOKEN_EXPIRED` | MFA challenge expired |
| 401 on wrong JWT audience | Cross-plane token misuse |

**Recovery:** Re-login; complete MFA; select org; unlock wait after lockout; refresh tokens before expiry.

---

# 17. Security

| Topic | Implementation |
|-------|----------------|
| Authentication | Email/password; optional MFA; SSO for enterprise |
| Authorization | Org roles + project capabilities + entitlements + platform roles |
| Password policy | Gateway min length 8; bcrypt cost 12; no complexity regex in auth-svc |
| Encryption | MFA secrets AES-256-GCM; webhook secrets encrypted at rest |
| JWT | Asymmetric keys (`JWT_ACCESS_SECRET` / `JWT_PUBLIC_KEY`); audience separation |
| Sessions | Refresh tokens stored hashed; revoke endpoints |
| Cookies | Token storage strategy is client-defined — **Requires Developer Confirmation** |
| Audit logs | Org audit via admin-svc; platform audit via platform-svc |
| Best practices | Use MFA; rotate API/webhook secrets; least-privilege roles; HTTPS only in production |

Account lockout: progressive delays after 3 failures; 10 failures → 30 minutes lock.

---

# 18. Frequently Asked Questions

**Q: What is the difference between Taskio and RWPTMS?**  
A: RWPTMS is the system name; Taskio is the product brand used in portals and SaaS domains.

**Q: Why can’t I open Admin pages?**  
A: Employees are restricted to `/employee/*`. Managers and org admins use `/admin/*`.

**Q: Why is a menu item missing?**  
A: Your plan may lack the entitlement feature key, or your role is insufficient.

**Q: I belong to multiple companies. How do I switch?**  
A: Use organization selection at login or switch-org after login (`/v1/auth/memberships`, `/v1/auth/switch-org`).

**Q: Does accepting an invite log me in automatically?**  
A: No. Invite accept returns profile confirmation without JWTs; you must log in.

**Q: What happens if I fail login too many times?**  
A: After repeated failures the account locks temporarily (30 minutes at 10 failures).

**Q: Who can change billing?**  
A: Only `org_admin`.

**Q: Are screenshots always captured?**  
A: Only when monitoring/screenshot policy and entitlements enable capture during applicable sessions.

**Q: How do external guests join meetings?**  
A: Via the public join link/token; they do not need a workspace account.

**Q: Where is API documentation?**  
A: Gateway Swagger at `/api/docs` and Markdown guides under `docs/api/`.

---

# 19. Troubleshooting

See also [TROUBLESHOOTING.md](./TROUBLESHOOTING.md).

| Problem | Possible causes | Solutions |
|---------|-----------------|-----------|
| Cannot log in | Wrong password; lockout; suspended; wrong tenant slug | Reset password; wait for unlock; contact org admin |
| MFA loop / expired | `mfa_token` TTL exceeded | Restart login; request new OTP |
| Blank realtime status | WS URL misconfigured; CORS; WS down | Verify `RWPTMS_WS_URL` / client WS env; check ws-gateway |
| Meeting audio fails | LiveKit ports/firewall; missing mic permission | Allow media permissions; verify `LIVEKIT_WS_URL` and UDP range |
| Features missing after upgrade | Stale JWT entitlements | Refresh tokens / re-login |
| Agent offline | Registration/heartbeat failure; network | Re-register agent; check agent logs and gateway reachability |
| Export never ready | Report job failure; notification prefs | Check notifications; retry export; contact support with `requestId` |
| 401 on admin.taskio APIs | Using workspace token on platform routes | Use platform login tokens only |

---

# 20. Glossary

| Term | Definition |
|------|------------|
| **RWPTMS** | Remote Workforce Productivity & Task Management System |
| **Taskio** | Commercial product brand for RWPTMS SaaS |
| **Tenant / Organization** | Customer account boundary for data isolation |
| **Workspace JWT** | Access token with `aud: workspace` for customer APIs |
| **Platform JWT** | Access token with `aud: platform` for Taskio staff APIs |
| **Entitlement** | Feature key granted by subscription plan |
| **Work session** | Checked-in period of attendance |
| **Task timer** | Per-task timing distinct from work-session clock |
| **Agent** | Desktop client that reports activity/screenshots |
| **Kanban** | Board visualization of task columns/statuses |
| **SCIM** | System for Cross-domain Identity Management |
| **LiveKit** | WebRTC media infrastructure for voice/video |
| **NATS** | Messaging system connecting microservices |
| **Gateway** | Public HTTP API entrypoint |

---

# 21. Appendix

## 21.1 Database Overview

See [DATABASE_OVERVIEW.md](./DATABASE_OVERVIEW.md) and `docs/database-schema-reference.md`.

## 21.2 API Overview

See [API_OVERVIEW.md](./API_OVERVIEW.md). Primary public surface: `/v1/*` via `gateway`.

## 21.3 Configuration Files

| File | Purpose |
|------|---------|
| `.env.example` | Local development variables |
| `.env.production.example` | Production Docker Compose variables |
| `docker-compose.yml` | Local infrastructure |
| `docker-compose.prod.yml` | Production stack |
| `deploy/nginx/rwptms.conf.example` | Reverse proxy example |
| `nats.conf` | NATS configuration |

## 21.4 Folder Structure (backend monorepo)

```
rwptms/
├── apps/                 # Nest microservices + gateway
├── libs/shared/          # Shared DTOs, guards, entitlements, roles
├── docs/                 # Architecture, API, frontend, deployment docs
├── scripts/              # Migrations, seeds, ops scripts
├── postman/              # API collections
├── deploy/nginx/         # Nginx samples
├── secrets/              # Local JWT key mounts
├── docker-compose*.yml
├── package.json
└── README.md
```

## 21.5 Third-Party Libraries (selected)

NestJS, TypeORM, PostgreSQL, NATS, Redis, Socket.IO, LiveKit, Stripe, MinIO/S3 clients, Nodemailer, Meilisearch (prod), `@node-saml` (SSO), bcrypt, class-validator.

## 21.6 Licenses

Root `package.json` declares `"license": "UNLICENSED"` (proprietary). Third-party dependency licenses are governed by their respective packages in `node_modules` / lockfile — produce an SBOM for formal release if required.

## 21.7 References

- `README.md`
- `docs/BACKEND_ARCHITECTURE.md`
- `docs/SYSTEM_OVERVIEW_AND_API_GUIDE.md`
- `docs/APPS_FEATURES_APIS_WORKFLOWS.md`
- `docs/PERMISSION_MATRIX.md`
- `docs/frontend/00-ARCHITECTURE-ROLES-AND-AUTH.md`
- `docs/frontend/01-CUSTOMER-WORKSPACE-PORTAL.md`
- `docs/frontend/02-TASKIO-PLATFORM-ADMIN-PORTAL.md`
- `docs/api/*.md`
- `docs/NOTIFICATIONS_AND_WEBHOOKS.md`
- `docs/deployment/ubuntu-production.md`

---

*End of User Guide*

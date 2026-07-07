# Backend API QA User Stories (Gateway `/v1`)

**Audience:** QA engineers testing via Postman, curl, or any HTTP client — independent of frontend.

**Story ID prefix:** `API`

**Base URL:** `{{baseUrl}}` = gateway host (e.g. `http://localhost:3000`). All routes below are prefixed with **`/v1`**.

**Response envelope:**
```json
{ "success": true, "data": { ... } }
{ "success": false, "error": { "code": "NOT_FOUND", "message": "...", "request_id": "..." } }
```

**Auth headers (use the correct token type per story):**

| Token type | Header | How to obtain |
|------------|--------|----------------|
| **Workspace JWT** | `Authorization: Bearer <workspace_access_token>` | `POST /v1/auth/login` → `data.accessToken` |
| **Platform JWT** | `Authorization: Bearer <platform_access_token>` | `POST /v1/platform/auth/login` |
| **API key** | `Authorization: Bearer tk_live_…` **or** `x-api-key: tk_live_…` | `POST /v1/integrations/api-keys` (org admin JWT) |
| **OAuth access token** | `Authorization: Bearer <oauth_access_token>` | PKCE flow: `GET /v1/oauth/authorize` → `POST /v1/oauth/token` |
| **SCIM token** | `Authorization: Bearer <scim_bearer_token>` | Provisioned per org (enterprise) |
| **Agent** | Same as workspace JWT | Login as employee; agent endpoints use `AgentJwtGuard` |

**API key format:** `tk_live_` + 48 hex characters. Scope-limited keys must include scopes required by the route (`tasks:read`, `tasks:write`, `projects:read`, `webhooks:manage`).

**Cross-org isolation rule (most domains):** Authenticate as Org A; use a resource UUID from Org B. **Expected: `404 NOT_FOUND`** (not `403`) for tasks, projects, users, channels — avoids leaking resource existence. **Exception:** same-org role violations → **`403 FORBIDDEN`**.

**Rate limits (verified in code):**

| Layer | Limit | Window | Response |
|-------|-------|--------|----------|
| Global throttler | 1000 req | 15 min | `429 RATE_LIMIT_EXCEEDED` |
| Org middleware (`OrgRateLimitMiddleware`) | free **300**, team **1000**, business **3000**, enterprise **10000** | 60s | `429 RATE_LIMIT_EXCEEDED` + `Retry-After: 60` |
| API key (`ApiKeyAuthGuard`) | **300** | 60s per key | `429 RATE_LIMIT_EXCEEDED` |
| Auth `POST /auth/register`, `/auth/forgot-password` | **5** | 1 hour | `429` |
| Auth `POST /auth/login` | **10** | 15 min | `429` |
| Public meetings/notion | **60** | 60s per IP | `429` |

Org rate limit applies only when workspace JWT contains `orgId` claim; skipped for `/auth/login`, `/webhooks/`, `/health`, `/api/docs`.

**Quota / entitlement codes (403):** `FEATURE_NOT_AVAILABLE`, `SUBSCRIPTION_INACTIVE`, `SUBSCRIPTION_READ_ONLY`, `TENANT_SUSPENDED`, `SEAT_LIMIT_REACHED`, `PROJECT_LIMIT_REACHED`, `STORAGE_LIMIT_REACHED`, `FEATURE_LIMIT_REACHED`, `INSUFFICIENT_SCOPE`, `MISSING_ORG_CONTEXT`.

**Postman collections:** `backend/rwptms/postman/*.postman_collection.json`, `docs/postman/rwptms-backend.postman_collection.json`.

---

## Route inventory (gateway `/v1`)

<details>
<summary>Click to expand full route groups from <code>apps/gateway/src/controllers</code></summary>

- **auth** — register, login, select-org, memberships, switch-org, refresh, logout, sessions, forgot/reset password, MFA, SSO, invite/accept
- **users** — auth/me, users/*, organizations/me, teams/*
- **tasks** — full CRUD + comments, attachments, dependencies, worklogs, watchers, links
- **projects** — CRUD, kanban, columns, members, sprints, epics, fields, automations
- **time** — checkin/checkout, shifts, leave, disputes, breaks, task timers, sessions
- **billing** — plans (public), offers/validate, subscription, usage, invoices, checkout, portal, downgrade
- **reports** — me, team, org, export, thresholds, alerts
- **admin** — policy, audit-logs, agents
- **super-admin** — orgs, plan builder, agent-versions, backfill
- **platform/** — auth, tenants, plans, coupons, support, compliance, operators, stats
- **channels, messages, voice** — comm
- **notion/pages**, **notion/assets**, **public/notion**
- **meetings**, **public/meetings**
- **notifications** (+ webhooks sub-routes)
- **integrations/api-keys**, **oauth/**
- **scim/v2** — Users, Groups
- **agent** — register, config, session/sync, activity/batch, heartbeat
- **support/tickets**
- **compliance/gdpr**, **enterprise/sso**
- **search**, **views**, **dashboards**, **dashboard/employee**, **activity**, **screenshots**, **app-classifications**, **monitoring/policy/me**, **insights/standup**

**Not on gateway:** `POST /webhooks/stripe` on **billing-svc** (separate HTTP port).

</details>

---

# Auth (`/v1/auth`)

---
**Story ID:** API-001  
**Feature area:** Auth — Register (happy path)  
**As a** new organization owner  
**I want to** register via the public register endpoint  
**So that** a workspace and admin account are created  

**Preconditions:** Email not already registered.

**Test steps:**
1. `POST {{baseUrl}}/v1/auth/register`  
   Headers: `Content-Type: application/json`  
   Body:
   ```json
   {
     "orgName": "QA Test Org",
     "email": "qa-admin-{{timestamp}}@example.com",
     "password": "StrongPass123!",
     "firstName": "QA",
     "lastName": "Admin",
     "timezone": "Africa/Cairo"
   }
   ```

**Expected result:** `201` or `200` with `success: true`; response includes org slug / workspace URL fields per `RegisterSuccessResponseDto`.

**Edge cases to also test:**
- Omit `orgName` → `400 VALIDATION_ERROR`
- `password` shorter than 8 chars → `400 VALIDATION_ERROR`
- Invalid `email` format → `400 VALIDATION_ERROR`
- Duplicate email → `409 CONFLICT` (or domain-specific code from auth-svc)

**Cross-portal dependency (if any):** None (public).

---

**Story ID:** API-002  
**Feature area:** Auth — Login (happy path)  
**As a** workspace member  
**I want to** obtain a workspace JWT  
**So that** I can call authenticated APIs  

**Preconditions:** User exists in target org.

**Test steps:**
1. `POST {{baseUrl}}/v1/auth/login`  
   Body:
   ```json
   {
     "email": "manager@acme.test",
     "password": "StrongPass123!",
     "workspaceSlug": "acme-test"
   }
   ```
2. Save `data.accessToken` and `data.refreshToken`.

**Expected result:** `200`, `success: true`, non-empty `accessToken`. JWT payload contains `orgId`, `role`, `sub` (userId).

**Edge cases to also test:**
- Wrong password → `401 UNAUTHORIZED`
- Missing `Authorization` on protected route → `401`
- Expired access token on `GET /v1/auth/me` → `401 TOKEN_EXPIRED`

**Cross-portal dependency (if any):** `POST /v1/auth/login`

---

**Story ID:** API-003  
**Feature area:** Auth — Login rate limit  
**As a** security tester  
**I want to** verify login throttling  
**So that** brute-force attempts are limited  

**Preconditions:** None.

**Test steps:**
1. Send **11** `POST /v1/auth/login` requests within 15 minutes with wrong password for the same email.

**Expected result:** First 10 return `401`; 11th returns **`429 RATE_LIMIT_EXCEEDED`**.

**Cross-portal dependency (if any):** `@Throttle({ limit: 10, ttl: 900000 })` on login handler.

---

**Story ID:** API-004  
**Feature area:** Auth — Refresh & logout  
**As a** signed-in user  
**I want to** refresh and revoke tokens  
**So that** session lifecycle is correct  

**Preconditions:** Valid refresh token from API-002.

**Test steps:**
1. `POST {{baseUrl}}/v1/auth/refresh`  
   Body: `{ "refreshToken": "<refresh_token>" }`
2. `POST {{baseUrl}}/v1/auth/logout`  
   Headers: `Authorization: Bearer <new_access_token>`

**Expected result:** Refresh returns new token pair. Logout returns success. Subsequent use of old refresh token → `401`.

**Cross-portal dependency (if any):** `POST /v1/auth/refresh`, `POST /v1/auth/logout`

---

**Story ID:** API-005  
**Feature area:** Auth — Multi-org switch  
**As a** user in multiple orgs  
**I want to** switch organization context  
**So that** JWT `orgId` changes  

**Preconditions:** User with 2+ memberships.

**Test steps:**
1. `POST /v1/auth/login` without `orgId` → if `org_selection_required`, note `login_session`.
2. `POST /v1/auth/login/select-org`  
   Body: `{ "login_session": "<session>", "orgId": "<target_org_uuid>" }`
3. Or with existing JWT: `POST /v1/auth/switch-org`  
   Body: `{ "orgId": "<other_org_uuid>" }`

**Expected result:** New tokens scoped to selected org. `GET /v1/organizations/me` returns matching org.

**Cross-portal dependency (if any):** `POST /v1/auth/login/select-org`, `POST /v1/auth/switch-org`

---

**Story ID:** API-006  
**Feature area:** Auth — Forgot / reset password  
**As a** user who forgot password  
**I want to** reset via token  
**So that** I can log in again  

**Preconditions:** Valid user email; reset token from email or test harness.

**Test steps:**
1. `POST /v1/auth/forgot-password`  
   Body: `{ "email": "user@acme.test" }`
2. `POST /v1/auth/reset-password`  
   Body: `{ "token": "<reset_token>", "password": "NewStrongPass456!" }`

**Expected result:** Forgot returns success (even for unknown email — VERIFY: confirm no email enumeration). Reset with valid token → `200`; login with new password works.

**Edge cases to also test:**
- Forgot: >5 requests/hour → `429`
- Reset with invalid token → `400` or `401` per auth-svc

**Cross-portal dependency (if any):** `POST /v1/auth/forgot-password`, `POST /v1/auth/reset-password`

---

**Story ID:** API-007  
**Feature area:** Auth — MFA challenge (public)  
**As a** MFA-enabled user  
**I want to** complete MFA after password login  
**So that** I receive a full workspace JWT  

**Preconditions:** User with MFA enabled; `mfa_token` from login `mfa_required` response.

**Test steps:**
1. `POST /v1/auth/mfa/challenge`  
   Body: `{ "mfa_token": "<token>", "code": "123456", "orgId": "<optional>" }`

**Expected result:** Valid code → token pair. Invalid code → `401`.

**Cross-portal dependency (if any):** `POST /v1/auth/mfa/challenge`

---

**Story ID:** API-008  
**Feature area:** Auth — Platform login (separate JWT)  
**As a** platform operator  
**I want to** authenticate to platform APIs  
**So that** I can manage tenants  

**Preconditions:** Platform operator account.

**Test steps:**
1. `POST {{baseUrl}}/v1/platform/auth/login`  
   Body: `{ "email": "operator@taskio.digital", "password": "<password>" }`

**Expected result:** `200` with platform `accessToken`. This token must **not** work on `GET /v1/tasks` (workspace routes).

**Edge cases to also test:**
- Use platform JWT on `GET /v1/platform/stats` → `200`
- Use platform JWT on `GET /v1/users` → `401` or `403`

**Cross-portal dependency (if any):** `POST /v1/platform/auth/login`

---

# Users & organizations (`/v1/users`, `/v1/organizations`, `/v1/teams`)

---
**Story ID:** API-009  
**Feature area:** Users — Get current user (happy path)  
**As a** authenticated workspace member  
**I want to** fetch my profile  
**So that** clients can render user context  

**Preconditions:** Workspace JWT.

**Test steps:**
1. `GET {{baseUrl}}/v1/auth/me`  
   Headers: `Authorization: Bearer <workspace_jwt>`

**Expected result:** `200`, `data` includes `id`, `email`, `role`, `orgId` (or org fields).

**Edge cases to also test:**
- No header → `401`
- Malformed Bearer → `401`

**Cross-portal dependency (if any):** `GET /v1/auth/me`

---

**Story ID:** API-010  
**Feature area:** Users — Invite (happy path)  
**As an** org admin  
**I want to** invite a user by email  
**So that** they can join the workspace  

**Preconditions:** Org admin JWT; available seat quota.

**Test steps:**
1. `POST {{baseUrl}}/v1/users/invite`  
   Headers: `Authorization: Bearer <org_admin_jwt>`  
   Body:
   ```json
   {
     "email": "newhire@acme.test",
     "role": "employee",
     "firstName": "New",
     "lastName": "Hire"
   }
   ```

**Expected result:** `201`/`200` with invite record; invited user appears in `GET /v1/users?status=invited`.

**Edge cases to also test:**
- `manager` JWT → `403 FORBIDDEN` (requires `org_admin` or `manager` per `@Roles` — both allowed for invite)
- `employee` JWT → `403 FORBIDDEN`
- Invalid `email` → `400 VALIDATION_ERROR`
- Seat limit exceeded → `403 SEAT_LIMIT_REACHED`

**Cross-portal dependency (if any):** `POST /v1/users/invite`

---

**Story ID:** API-011  
**Feature area:** Users — Cross-org user access  
**As a** security tester  
**I want to** verify another org's user ID is not readable  
**So that** tenant isolation holds  

**Preconditions:** JWT for Org A; `userId` belonging to Org B only.

**Test steps:**
1. `GET {{baseUrl}}/v1/users/<org_b_user_uuid>`  
   Headers: `Authorization: Bearer <org_a_jwt>`

**Expected result:** **`404 NOT_FOUND`** with message like "User not found in organization" — **not** `403`.

**Cross-portal dependency (if any):** `GET /v1/users/:id`

---

**Story ID:** API-012  
**Feature area:** Users — Update organization (role gate)  
**As an** org admin  
**I want to** patch organization settings  
**So that** org profile is updated  

**Preconditions:** Org admin JWT.

**Test steps:**
1. `PATCH {{baseUrl}}/v1/organizations/me`  
   Body: `{ "name": "Acme QA Updated", "timezone": "UTC" }`  
   (VERIFY exact field names in `UpdateOrganizationDto` before testing.)

**Expected result:** `200` with updated org.

**Edge cases to also test:**
- `manager` JWT → `403 FORBIDDEN`

**Cross-portal dependency (if any):** `PATCH /v1/organizations/me`

---

**Story ID:** API-013  
**Feature area:** Teams — CRUD (happy path)  
**As a** manager  
**I want to** create a team and add a member  
**So that** project assignment by team works  

**Preconditions:** Manager or org admin JWT.

**Test steps:**
1. `POST {{baseUrl}}/v1/teams`  
   Body: `{ "name": "QA Team", "description": "API testers" }`
2. `POST {{baseUrl}}/v1/teams/<teamId>/members`  
   Body: `{ "userId": "<employee_uuid>", "role": "member" }`

**Expected result:** `200`/`201`; `GET /v1/teams` lists team with member count.

**Edge cases to also test:**
- `employee` JWT → `403` on create

**Cross-portal dependency (if any):** `POST /v1/teams`, `POST /v1/teams/:id/members`

---

# Tasks (`/v1/tasks`)

**Auth:** `WorkspaceOrApiKeyGuard` + `OAuthScopeGuard` + `EntitlementGuard` (`CORE_PM`).  
**API key scopes:** `tasks:read` on `GET /`, `GET /schedule`; `tasks:write` on `POST /`.  
**OAuth:** Scope enforced only when `authType === 'oauth'`.

---
**Story ID:** API-014  
**Feature area:** Tasks — Create (workspace JWT happy path)  
**As a** project member  
**I want to** create a task  
**So that** work is tracked on the board  

**Preconditions:** Workspace JWT with `core.pm` entitlement; valid `projectId` in same org.

**Test steps:**
1. `POST {{baseUrl}}/v1/tasks`  
   Headers: `Authorization: Bearer <workspace_jwt>`  
   Body:
   ```json
   {
     "projectId": "6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f",
     "title": "API test task",
     "description": "Created by QA",
     "priority": "high",
     "dueDate": "2026-12-31"
   }
   ```

**Expected result:** `201`/`200`, `data.id` UUID returned.

**Edge cases to also test:**
- Omit `projectId` → `400 VALIDATION_ERROR`
- Empty `title` → `400` (`@MinLength(1)`)
- `title` > 500 chars → `400`
- Invalid `projectId` UUID format → `400`
- `projectId` from another org → **`404 NOT_FOUND`** when fetching task (cross-org pattern)
- Org without `core.pm` → `403 FEATURE_NOT_AVAILABLE`

**Cross-portal dependency (if any):** `POST /v1/tasks`

---

**Story ID:** API-015  
**Feature area:** Tasks — List (API key `tasks:read`)  
**As an** integration using an API key  
**I want to** list tasks with read scope  
**So that** automation can sync tasks  

**Preconditions:** API key with scope `tasks:read` only.

**Test steps:**
1. `GET {{baseUrl}}/v1/tasks?page=1&limit=25`  
   Headers: `x-api-key: tk_live_<key>`

**Expected result:** `200`, paginated task list for key's org.

**Edge cases to also test:**
- Key without `tasks:read` → `403 INSUFFICIENT_SCOPE`
- Key on `POST /v1/tasks` → `403 INSUFFICIENT_SCOPE` (needs `tasks:write`)
- JWT on same route → `200` (JWT skips OAuth scope check)

**Cross-portal dependency (if any):** `GET /v1/tasks`, API key via `POST /v1/integrations/api-keys`

---

**Story ID:** API-016  
**Feature area:** Tasks — Create (API key `tasks:write`)  
**As an** integration  
**I want to** create tasks with write scope  
**So that** external systems can open work items  

**Preconditions:** API key with `tasks:write`.

**Test steps:**
1. `POST {{baseUrl}}/v1/tasks` with same body as API-014  
   Headers: `Authorization: Bearer tk_live_<key_with_write>`

**Expected result:** `200`/`201` task created.

**Cross-portal dependency (if any):** `POST /v1/tasks`

---

**Story ID:** API-017  
**Feature area:** Tasks — OAuth scope enforcement  
**As a** security tester  
**I want to** confirm OAuth tokens respect scopes  
**So that** limited integrations cannot write tasks  

**Preconditions:** OAuth client authorized with **`tasks:read` only**; access token from `POST /v1/oauth/token`.

**Test steps:**
1. `GET /v1/tasks` with OAuth token → expect `200`
2. `POST /v1/tasks` with same token and valid body → expect **`403 INSUFFICIENT_SCOPE`**

**Expected result:** Read allowed; write denied with code `INSUFFICIENT_SCOPE`.

**Cross-portal dependency (if any):** `GET /v1/oauth/authorize`, `POST /v1/oauth/token`, `OAuthScopeGuard`

---

**Story ID:** API-018  
**Feature area:** Tasks — Cross-org task by ID  
**As a** security tester  
**I want to** fetch another org's task by UUID  
**So that** no data leaks across tenants  

**Preconditions:** Org A JWT; `taskId` existing only in Org B (verified in `task.service.spec.ts`).

**Test steps:**
1. `GET {{baseUrl}}/v1/tasks/<org_b_task_uuid>`  
   Headers: `Authorization: Bearer <org_a_jwt>`

**Expected result:** **`404 NOT_FOUND`** (repository filters `organizationId`).

**Cross-portal dependency (if any):** `GET /v1/tasks/:id`

---

**Story ID:** API-019  
**Feature area:** Tasks — Archive (role gate)  
**As a** manager  
**I want to** archive a task  
**So that** completed work leaves the active board  

**Preconditions:** Manager JWT; task in org.

**Test steps:**
1. `POST {{baseUrl}}/v1/tasks/<taskId>/archive`  
   Headers: `Authorization: Bearer <manager_jwt>`

**Expected result:** `200`; task appears in `GET /v1/tasks/archived`.

**Edge cases to also test:**
- `employee` JWT → `403 FORBIDDEN`

**Cross-portal dependency (if any):** `POST /v1/tasks/:id/archive`

---

**Story ID:** API-020  
**Feature area:** Tasks — API key on unsupported route  
**As a** security tester  
**I want to** confirm API keys only work on `@AllowsApiKey` routes  
**So that** keys cannot access arbitrary endpoints  

**Preconditions:** Valid API key.

**Test steps:**
1. `GET {{baseUrl}}/v1/auth/me`  
   Headers: `x-api-key: tk_live_<valid_key>`

**Expected result:** **`401`** with message **"API key auth not supported on this route"**.

**Cross-portal dependency (if any):** `ApiKeyAuthGuard` without `@AllowsApiKey` metadata.

---

# Projects (`/v1/projects`)

**Auth:** `WorkspaceOrApiKeyGuard` + `OAuthScopeGuard` + `EntitlementGuard` (`CORE_PM`).  
**API key:** `projects:read` on `GET /` only.

---
**Story ID:** API-021  
**Feature area:** Projects — Create (happy path)  
**As a** manager  
**I want to** create a project  
**So that** the team can track delivery  

**Preconditions:** Manager JWT; `core.pm`; under project quota.

**Test steps:**
1. `POST {{baseUrl}}/v1/projects`  
   Body:
   ```json
   {
     "name": "QA API Project",
     "description": "Created via API test",
     "color": "#3b82f6",
     "startDate": "2026-04-01",
     "targetDate": "2026-06-30"
   }
   ```

**Expected result:** `201`/`200` with project `id`.

**Edge cases to also test:**
- `name` with 1 character → `400` (`@MinLength(2)`)
- `employee` JWT → `403 FORBIDDEN`
- Project quota exceeded (plan `maxProjects`, overage `block`) → **`403 PROJECT_LIMIT_REACHED`**

**Cross-portal dependency (if any):** `POST /v1/projects`, billing quota check in project-svc

---

**Story ID:** API-022  
**Feature area:** Projects — List (API key `projects:read`)  
**As an** integration  
**I want to** list projects with read-only API key  
**So that** I can display project catalog  

**Preconditions:** API key with `projects:read`.

**Test steps:**
1. `GET {{baseUrl}}/v1/projects`  
   Headers: `x-api-key: tk_live_<key>`

**Expected result:** `200` project list.

**Edge cases to also test:**
- API key without `projects:read` → `403 INSUFFICIENT_SCOPE`
- `POST /v1/projects` with same key → `401` "API key auth not supported" (no `@AllowsApiKey` on POST)

**Cross-portal dependency (if any):** `GET /v1/projects`

---

**Story ID:** API-023  
**Feature area:** Projects — Cross-org project  
**As a** security tester  
**I want to** access another org's project by ID  
**So that** tenant boundaries hold  

**Preconditions:** Org A JWT; `projectId` from Org B.

**Test steps:**
1. `GET {{baseUrl}}/v1/projects/<org_b_project_uuid>`  
   Headers: `Authorization: Bearer <org_a_jwt>`

**Expected result:** **`404 NOT_FOUND`** (org-scoped lookup).

**Cross-portal dependency (if any):** `GET /v1/projects/:id`

---

**Story ID:** API-024  
**Feature area:** Projects — Kanban board  
**As a** project member  
**I want to** fetch kanban columns and tasks  
**So that** clients render the board  

**Preconditions:** Workspace JWT; project membership.

**Test steps:**
1. `GET {{baseUrl}}/v1/projects/<projectId>/kanban`  
   Headers: `Authorization: Bearer <workspace_jwt>`

**Expected result:** `200` with columns and cards/tasks structure per API schema.

**Cross-portal dependency (if any):** `GET /v1/projects/:id/kanban`

---

# Time (`/v1/time`)

**Auth:** Workspace JWT + `EntitlementGuard` (HR feature keys per endpoint). Many manager-only routes use `@Roles(MANAGER, ORG_ADMIN)`.

---
**Story ID:** API-025  
**Feature area:** Time — Check-in / check-out (happy path)  
**As an** employee  
**I want to** check in and out  
**So that** attendance is recorded  

**Preconditions:** Employee JWT; `hr.attendance` entitlement; not already checked in (for check-in).

**Test steps:**
1. `POST {{baseUrl}}/v1/time/checkin`  
   Body: `{ "timezone": "Africa/Cairo", "lat": 30.0, "lng": 31.2, "accuracyM": 10 }`
2. `POST {{baseUrl}}/v1/time/checkout`  
   Body: `{}` or per `CheckoutDto` (VERIFY optional fields)

**Expected result:** Both return `200`; `GET /v1/time/sessions` shows closed session.

**Edge cases to also test:**
- Double check-in → VERIFY: `409` or `400` from time-svc — confirm behavior before testing.
- Without entitlement → `403 FEATURE_NOT_AVAILABLE`

**Cross-portal dependency (if any):** `POST /v1/time/checkin`, `POST /v1/time/checkout`

---

**Story ID:** API-026  
**Feature area:** Time — Leave request  
**As an** employee  
**I want to** submit leave  
**So that** managers can approve  

**Preconditions:** `hr.leave` entitlement.

**Test steps:**
1. `POST {{baseUrl}}/v1/time/leave-requests`  
   Body:
   ```json
   {
     "startDate": "2026-08-01",
     "endDate": "2026-08-05",
     "type": "annual",
     "reason": "Family trip"
   }
   ```

**Expected result:** `201`/`200` with leave request id.

**Edge cases to also test:**
- Missing `startDate` → `400 VALIDATION_ERROR`

**Cross-portal dependency (if any):** `POST /v1/time/leave-requests`

---

**Story ID:** API-027  
**Feature area:** Time — Manager shift list  
**As a** manager  
**I want to** list shifts  
**So that** I configure workforce policies  

**Preconditions:** Manager JWT; `hr.shifts`.

**Test steps:**
1. `GET {{baseUrl}}/v1/time/shifts`  
   Headers: `Authorization: Bearer <manager_jwt>`

**Expected result:** `200` array (may be empty).

**Edge cases to also test:**
- `employee` JWT → `403 FORBIDDEN`

**Cross-portal dependency (if any):** `GET /v1/time/shifts`

---

**Story ID:** API-028  
**Feature area:** Time — Session validate (agent alignment)  
**As an** employee with desktop agent  
**I want to** validate active session server-side  
**So that** agent and portal stay in sync  

**Preconditions:** Active session from check-in.

**Test steps:**
1. `GET {{baseUrl}}/v1/time/session/validate`  
   Headers: `Authorization: Bearer <workspace_jwt>`

**Expected result:** `200` indicating valid active session with session id.

**Cross-portal dependency (if any):** `GET /v1/time/session/validate`

---

# Billing (`/v1/billing`)

---
**Story ID:** API-029  
**Feature area:** Billing — Public plans (happy path)  
**As a** anonymous visitor  
**I want to** list public plans  
**So that** marketing can show pricing  

**Preconditions:** None.

**Test steps:**
1. `GET {{baseUrl}}/v1/billing/plans`

**Expected result:** `200`, `success: true`, array of plans with pricing/features. **No auth header.**

**Cross-portal dependency (if any):** `GET /v1/billing/plans`

---

**Story ID:** API-030  
**Feature area:** Billing — Validate coupon  
**As a** signup flow  
**I want to** validate a coupon code  
**So that** checkout shows discount  

**Preconditions:** Known valid/invalid coupon codes in test env.

**Test steps:**
1. `POST {{baseUrl}}/v1/billing/offers/validate`  
   Body: `{ "couponCode": "LAUNCH20", "planSlug": "team" }`

**Expected result:** `200` with `{ valid: true, offer: {...} }` or `{ valid: false, offer: null }` for invalid — **not** an HTTP error for invalid coupon.

**Edge cases to also test:**
- Empty `couponCode` → `400` (`@MinLength(1)`)

**Cross-portal dependency (if any):** `POST /v1/billing/offers/validate`

---

**Story ID:** API-031  
**Feature area:** Billing — Subscription (org admin)  
**As an** org admin  
**I want to** read subscription and usage  
**So that** billing UI is accurate  

**Preconditions:** Org admin JWT.

**Test steps:**
1. `GET {{baseUrl}}/v1/billing/subscription`
2. `GET {{baseUrl}}/v1/billing/usage`
3. `GET {{baseUrl}}/v1/billing/invoices`

**Expected result:** All `200` for org admin.

**Edge cases to also test:**
- `manager` JWT → `403 FORBIDDEN`
- No auth → `401`

**Cross-portal dependency (if any):** `GET /v1/billing/subscription`, `/usage`, `/invoices`

---

**Story ID:** API-032  
**Feature area:** Billing — Checkout session  
**As an** org admin  
**I want to** create a Stripe checkout session  
**So that** the org can upgrade  

**Preconditions:** Org admin JWT; Stripe configured in env.

**Test steps:**
1. `POST {{baseUrl}}/v1/billing/checkout`  
   Body:
   ```json
   {
     "planSlug": "team",
     "seats": 10,
     "interval": "monthly",
     "couponCode": "LAUNCH20"
   }
   ```

**Expected result:** `200` with `url` field (Stripe Checkout URL).

**Edge cases to also test:**
- `seats: 0` → `400` (`@Min(1)`)
- Invalid `interval` → `400`

**Cross-portal dependency (if any):** `POST /v1/billing/checkout`

---

**Story ID:** API-033  
**Feature area:** Billing — Stripe webhook idempotency (billing-svc)  
**As a** platform engineer  
**I want to** verify duplicate Stripe events are ignored  
**So that** webhooks are safe to retry  

**Preconditions:** Access to billing-svc URL; valid `stripe-signature` for test event (Stripe CLI).

**Test steps:**
1. `POST {{billingSvcUrl}}/webhooks/stripe`  
   Headers: `stripe-signature: <sig>`  
   Body: raw Stripe event JSON (same `id` twice)
2. Send identical event a second time.

**Expected result:** Both return **`200 { "received": true }`**. Second delivery does not double-apply subscription changes (idempotent claim in `tryClaimStripeEvent`).

**Edge cases to also test:**
- Invalid signature → **`400 STRIPE_SIGNATURE_INVALID`**

**Cross-portal dependency (if any):** billing-svc `StripeWebhookController` — **not** on gateway port.

---

# Reports (`/v1/reports`)

**Auth:** JWT + `EntitlementGuard` (`REPORTS_PRODUCTIVITY`; exports also `REPORTS_EXPORTS`).

---
**Story ID:** API-034  
**Feature area:** Reports — Personal report (happy path)  
**As an** employee  
**I want to** fetch my productivity report  
**So that** dashboard data is available  

**Preconditions:** Workspace JWT with reports entitlement.

**Test steps:**
1. `GET {{baseUrl}}/v1/reports/me?date=2026-04-01`  
   Headers: `Authorization: Bearer <workspace_jwt>`

**Expected result:** `200` with report payload.

**Edge cases to also test:**
- Without entitlement → `403 FEATURE_NOT_AVAILABLE`

**Cross-portal dependency (if any):** `GET /v1/reports/me`

---

**Story ID:** API-035  
**Feature area:** Reports — Team drilldown (role gate)  
**As a** manager  
**I want to** view another user's report  
**So that** I can coach performance  

**Preconditions:** Manager JWT.

**Test steps:**
1. `GET {{baseUrl}}/v1/reports/user/<employee_user_uuid>`

**Expected result:** `200` for user in same org.

**Edge cases to also test:**
- `employee` JWT → `403 FORBIDDEN`
- User UUID from **other org** → **`404 NOT_FOUND`**

**Cross-portal dependency (if any):** `GET /v1/reports/user/:userId`

---

**Story ID:** API-036  
**Feature area:** Reports — Export (happy path)  
**As a** manager  
**I want to** request a data export  
**So that** I can download CSV/PDF  

**Preconditions:** Manager JWT; `reports.exports`.

**Test steps:**
1. `POST {{baseUrl}}/v1/reports/export`  
   Body: (VERIFY exact `ExportReportDto` fields — typically report type, date range, format)
   ```json
   {
     "reportType": "productivity",
     "startDate": "2026-04-01",
     "endDate": "2026-04-30",
     "format": "csv"
   }
   ```

**Expected result:** `200`/`202` with `exportId`. Poll `GET /v1/reports/export/<exportId>` until ready; download via `GET /v1/reports/export/<exportId>/download`.

**Cross-portal dependency (if any):** `POST /v1/reports/export`, `GET /v1/reports/export/:exportId/download`

---

# Admin (`/v1/admin`)

**Auth:** Workspace JWT. Role requirements per endpoint.

---
**Story ID:** API-037  
**Feature area:** Admin — Get monitoring policy (employee-readable)  
**As an** employee  
**I want to** read org monitoring policy  
**So that** the agent knows screenshot rules  

**Preconditions:** Any org member JWT.

**Test steps:**
1. `GET {{baseUrl}}/v1/admin/policy`  
   Headers: `Authorization: Bearer <employee_jwt>`

**Expected result:** `200` with `screenshotsEnabled`, `intervalMins`, `retentionDays`, etc.

**Cross-portal dependency (if any):** `GET /v1/admin/policy`

---

**Story ID:** API-038  
**Feature area:** Admin — Update policy (manager gate)  
**As a** manager  
**I want to** update monitoring policy  
**So that** screenshot interval changes  

**Preconditions:** Manager JWT.

**Test steps:**
1. `PATCH {{baseUrl}}/v1/admin/policy`  
   Body: `{ "intervalMins": 10, "retentionDays": 30, "screenshotsEnabled": true }`

**Expected result:** `200` updated policy.

**Edge cases to also test:**
- `employee` JWT → `403 FORBIDDEN`

**Cross-portal dependency (if any):** `PATCH /v1/admin/policy`

---

**Story ID:** API-039  
**Feature area:** Admin — Audit logs (org admin)  
**As an** org admin  
**I want to** list audit logs  
**So that** I review security events  

**Preconditions:** Org admin JWT; `security.audit` entitlement.

**Test steps:**
1. `GET {{baseUrl}}/v1/admin/audit-logs?page=1&limit=50`  
   Headers: `Authorization: Bearer <org_admin_jwt>`

**Expected result:** `200` paginated logs.

**Edge cases to also test:**
- `manager` without entitlement → `403`

**Cross-portal dependency (if any):** `GET /v1/admin/audit-logs`

---

**Story ID:** API-040  
**Feature area:** Admin — List agents  
**As an** org admin  
**I want to** see registered desktop agents  
**So that** I can deregister stale installs  

**Preconditions:** Org admin JWT.

**Test steps:**
1. `GET {{baseUrl}}/v1/admin/agents`
2. `POST {{baseUrl}}/v1/admin/agents/<agentId>/deregister`

**Expected result:** List `200`; deregister `200` for valid agent in org.

**Cross-portal dependency (if any):** `GET /v1/admin/agents`, `POST /v1/admin/agents/:id/deregister`

---

# Platform (`/v1/platform/*`)

**Auth:** Platform JWT (`PlatformAuthGuard`). `PlatformRolesGuard` on sensitive mutations.

---
**Story ID:** API-041  
**Feature area:** Platform — System stats (happy path)  
**As a** platform support operator  
**I want to** read platform stats  
**So that** the admin dashboard shows totals  

**Preconditions:** Platform JWT (any operator role).

**Test steps:**
1. `GET {{baseUrl}}/v1/platform/stats`  
   Headers: `Authorization: Bearer <platform_jwt>`

**Expected result:** `200` with aggregate org/user counts.

**Edge cases to also test:**
- Workspace JWT → `401`/`403`

**Cross-portal dependency (if any):** `GET /v1/platform/stats`

---

**Story ID:** API-042  
**Feature area:** Platform — List tenants  
**As a** platform operator  
**I want to** list customer tenants  
**So that** I can support them  

**Preconditions:** Platform JWT.

**Test steps:**
1. `GET {{baseUrl}}/v1/platform/tenants?page=1&limit=20&search=acme`

**Expected result:** `200` paginated tenant list with subscription enrichment.

**Cross-portal dependency (if any):** `GET /v1/platform/tenants`

---

**Story ID:** API-043  
**Feature area:** Platform — Provision tenant (platform admin only)  
**As a** platform admin  
**I want to** provision a new tenant  
**So that** customers can be onboarded manually  

**Preconditions:** Platform JWT with `PLATFORM_ADMIN` role.

**Test steps:**
1. `POST {{baseUrl}}/v1/platform/tenants`  
   Body:
   ```json
   {
     "orgName": "Provisioned QA Org",
     "adminEmail": "admin-prov-{{timestamp}}@example.com",
     "adminFirstName": "Prov",
     "adminLastName": "Admin",
     "timezone": "UTC",
     "planSlug": "team",
     "seats": 5,
     "billingInterval": "monthly",
     "sendInviteEmail": false
   }
   ```

**Expected result:** `201`/`200` with org id and slug.

**Edge cases to also test:**
- Platform support role (non-admin) → `403` on POST (requires `PLATFORM_ADMIN`)
- Missing `orgName` → `400`

**Cross-portal dependency (if any):** `POST /v1/platform/tenants`

---

**Story ID:** API-044  
**Feature area:** Platform — Support tickets queue  
**As a** platform support operator  
**I want to** list and update customer support tickets  
**So that** I respond to org admins  

**Preconditions:** Platform JWT (`PLATFORM_ADMIN` or `PLATFORM_SUPPORT`).

**Test steps:**
1. `GET {{baseUrl}}/v1/platform/support/tickets`
2. `GET {{baseUrl}}/v1/platform/support/tickets/<ticketId>`
3. `PATCH {{baseUrl}}/v1/platform/support/tickets/<ticketId>/status`  
   Body: `{ "status": "in_progress" }` (VERIFY enum values)
4. `POST {{baseUrl}}/v1/platform/support/tickets/<ticketId>/messages`  
   Body: `{ "body": "We are investigating." }`

**Expected result:** All succeed with platform auth; workspace JWT → `401`/`403`.

**Cross-portal dependency (if any):** `/v1/platform/support/*`

---

# Communication (`/v1/channels`, messages, voice)

**Auth:** Workspace JWT + `CORE_CHAT` / `COLLAB_VOICE` entitlements.

---
**Story ID:** API-045  
**Feature area:** Comm — Create channel (happy path)  
**As a** workspace member  
**I want to** create a channel and post a message  
**So that** team chat works  

**Preconditions:** JWT with `core.chat`.

**Test steps:**
1. `POST {{baseUrl}}/v1/channels`  
   Body: `{ "name": "qa-api-channel", "type": "public", "memberUserIds": [] }`
2. `POST {{baseUrl}}/v1/channels/<channelId>/messages`  
   Body: `{ "content": "Hello from API QA" }`

**Expected result:** `201`/`200` for both; `GET /v1/channels/<channelId>/messages` returns message.

**Cross-portal dependency (if any):** `POST /v1/channels`, `POST /v1/channels/:id/messages`

---

**Story ID:** API-046  
**Feature area:** Comm — Cross-org channel  
**As a** security tester  
**I want to** read messages from another org's channel  
**So that** chat data does not leak  

**Preconditions:** Org A JWT; `channelId` from Org B.

**Test steps:**
1. `GET {{baseUrl}}/v1/channels/<org_b_channel_uuid>/messages`  
   Headers: `Authorization: Bearer <org_a_jwt>`

**Expected result:** **`404 NOT_FOUND`** (cross-org channel treated as not found per comm-svc pattern).

**Cross-portal dependency (if any):** `GET /v1/channels/:id/messages`

---

**Story ID:** API-047  
**Feature area:** Comm — Voice join  
**As a** workspace member  
**I want to** join a voice room  
**So that** audio collaboration works  

**Preconditions:** JWT with `collab.voice` (VERIFY feature key — `COLLAB_VOICE` in entitlements).

**Test steps:**
1. `POST {{baseUrl}}/v1/voice/<roomId>/join`  
   Body: `{}` (VERIFY `JoinVoiceDto`)

**Expected result:** `200` with LiveKit/token payload per API.

**Cross-portal dependency (if any):** `POST /v1/voice/:roomId/join`

---

# Notion (`/v1/notion`)

**Auth:** JWT + `WORKSPACE_NOTION`. Public: `/v1/public/notion/pages/:shareToken` (no auth, 60/min).

---
**Story ID:** API-048  
**Feature area:** Notion — Create page (happy path)  
**As a** workspace member  
**I want to** create a Notion page  
**So that** docs live in the workspace tree  

**Preconditions:** JWT with `workspace.notion`.

**Test steps:**
1. `POST {{baseUrl}}/v1/notion/pages`  
   Body:
   ```json
   {
     "title": "QA API Page",
     "pageKind": "document",
     "parentId": null
   }
   ```
2. `PUT {{baseUrl}}/v1/notion/pages/<pageId>/blocks`  
   Body: `{ "upsert": [{ "type": "paragraph", "content": "Test content" }] }` (VERIFY `BatchSaveNotionBlocksDto` shape)

**Expected result:** Page created; blocks saved.

**Cross-portal dependency (if any):** `POST /v1/notion/pages`, `PUT /v1/notion/pages/:id/blocks`

---

**Story ID:** API-049  
**Feature area:** Notion — Public share read  
**As a** anonymous reader  
**I want to** read a shared page by token  
**So that** external users can view docs  

**Preconditions:** Valid `shareToken` from `POST /v1/notion/pages/:id/share`.

**Test steps:**
1. `GET {{baseUrl}}/v1/public/notion/pages/<shareToken>`

**Expected result:** `200` read-only page + blocks. No `Authorization` header.

**Edge cases to also test:**
- Invalid token → `404`
- >60 requests/min same IP → `429`

**Cross-portal dependency (if any):** `GET /v1/public/notion/pages/:shareToken`

---

**Story ID:** API-050  
**Feature area:** Notion — Share management  
**As a** page owner  
**I want to** enable public share on a page  
**So that** I obtain a share token  

**Preconditions:** JWT; page in same org.

**Test steps:**
1. `POST {{baseUrl}}/v1/notion/pages/<pageId>/share`  
   Body: `{ "expiresAt": "2027-01-01T00:00:00.000Z" }`

**Expected result:** `200` with `shareToken` usable in API-049.

**Cross-portal dependency (if any):** `POST /v1/notion/pages/:id/share`

---

# Meetings (`/v1/meetings`, `/v1/public/meetings`)

---
**Story ID:** API-051  
**Feature area:** Meetings — Schedule (happy path)  
**As a** workspace member  
**I want to** create a meeting  
**So that** participants receive a join link  

**Preconditions:** JWT with `collab.meetings`.

**Test steps:**
1. `POST {{baseUrl}}/v1/meetings`  
   Body:
   ```json
   {
     "title": "QA API Standup",
     "startsAt": "2026-05-01T10:00:00.000Z",
     "endsAt": "2026-05-01T10:30:00.000Z",
     "timezone": "Africa/Cairo",
     "passcodeEnabled": false,
     "participantUserIds": []
   }
   ```

**Expected result:** `201`/`200` with meeting `id` and join URL/token fields.

**Edge cases to also test:**
- Missing `title` → `400`
- Meeting quota exceeded → `403 FEATURE_LIMIT_REACHED` (VERIFY per plan)

**Cross-portal dependency (if any):** `POST /v1/meetings`

---

**Story ID:** API-052  
**Feature area:** Meetings — Guest join (public)  
**As a** guest without account  
**I want to** preview and join via join token  
**So that** external attendees can participate  

**Preconditions:** Valid `joinToken` from meeting `joinUrl`.

**Test steps:**
1. `GET {{baseUrl}}/v1/public/meetings/<joinToken>`
2. `POST {{baseUrl}}/v1/public/meetings/<joinToken>/join`  
   Body: `{ "displayName": "Guest QA", "email": "guest@example.com" }`

**Expected result:** Preview `200` with `passcodeEnabled` boolean (never returns passcode value). Join `200` with LiveKit credentials.

**Edge cases to also test:**
- Wrong passcode when enabled → `403 INVALID_PASSCODE`
- Rate limit >60/min → `429`

**Cross-portal dependency (if any):** `GET|POST /v1/public/meetings/:joinToken/*`

---

**Story ID:** API-053  
**Feature area:** Meetings — Authenticated join  
**As a** logged-in participant  
**I want to** join my scheduled meeting  
**So that** I enter the video room  

**Preconditions:** Workspace JWT; meeting in same org.

**Test steps:**
1. `POST {{baseUrl}}/v1/meetings/<meetingId>/join`  
   Body: `{ "passcode": "1234" }` (if required)

**Expected result:** `200` with join payload.

**Cross-portal dependency (if any):** `POST /v1/meetings/:id/join`

---

# Integrations & OAuth (`/v1/integrations`, `/v1/oauth`)

---
**Story ID:** API-054  
**Feature area:** Integrations — Create API key (happy path)  
**As an** org admin  
**I want to** create a scoped API key  
**So that** integrations authenticate  

**Preconditions:** Org admin JWT; `INTEGRATIONS_API` / enterprise feature (VERIFY entitlement).

**Test steps:**
1. `POST {{baseUrl}}/v1/integrations/api-keys`  
   Body:
   ```json
   {
     "name": "QA read-only tasks",
     "scopes": ["tasks:read"],
     "expiresAt": "2027-01-01T00:00:00.000Z"
   }
   ```

**Expected result:** `201`/`200` with **full secret shown once** (`tk_live_...`). Store secret securely.

**Edge cases to also test:**
- `employee` JWT → `401`/`403`
- Empty `name` → VERIFY validation

**Cross-portal dependency (if any):** `POST /v1/integrations/api-keys`

---

**Story ID:** API-055  
**Feature area:** Integrations — List & revoke API keys  
**As an** org admin  
**I want to** list and delete API keys  
**So that** compromised keys are revoked  

**Preconditions:** Org admin JWT; at least one key exists.

**Test steps:**
1. `GET {{baseUrl}}/v1/integrations/api-keys`
2. `DELETE {{baseUrl}}/v1/integrations/api-keys/<keyId>`

**Expected result:** List shows keys (masked secret). After delete, key returns `401` on `GET /v1/tasks`.

**Cross-portal dependency (if any):** `GET|DELETE /v1/integrations/api-keys/:id`

---

**Story ID:** API-056  
**Feature area:** OAuth — Register client & token exchange  
**As an** org admin building an OAuth app  
**I want to** complete authorization code + PKCE flow  
**So that** I obtain an OAuth access token  

**Preconditions:** Org admin JWT; PKCE code_verifier/challenge pair generated.

**Test steps:**
1. `POST {{baseUrl}}/v1/oauth/clients`  
   Body: `{ "name": "QA OAuth App", "redirectUris": ["http://localhost:3000/callback"], "scopes": ["tasks:read", "tasks:write"] }`
2. `GET {{baseUrl}}/v1/oauth/authorize?client_id=<id>&redirect_uri=http://localhost:3000/callback&code_challenge=<challenge>&code_challenge_method=S256&response_type=code&scope=tasks:read`  
   Headers: `Authorization: Bearer <org_admin_jwt>`
3. `POST {{baseUrl}}/v1/oauth/token`  
   Body:
   ```json
   {
     "grant_type": "authorization_code",
     "code": "<auth_code>",
     "client_id": "<client_id>",
     "redirect_uri": "http://localhost:3000/callback",
     "code_verifier": "<verifier>"
   }
   ```

**Expected result:** Token response with `access_token`, `refresh_token`, `expires_in`, `scope`.

**Edge cases to also test:**
- `grant_type: "client_credentials"` → `400 Unsupported grant_type`
- Missing `code_verifier` → `400`

**Cross-portal dependency (if any):** `POST /v1/oauth/clients`, `GET /v1/oauth/authorize`, `POST /v1/oauth/token`

---

**Story ID:** API-057  
**Feature area:** OAuth — Scope negative (read-only token)  
**As a** security tester  
**I want to** prove write scope is required to create tasks  
**So that** OAuth least-privilege holds  

**Preconditions:** OAuth token with `scope=tasks:read` only (from API-056 step 2 with read scope).

**Test steps:**
1. `POST {{baseUrl}}/v1/tasks` with OAuth token and valid body.

**Expected result:** **`403 INSUFFICIENT_SCOPE`**.

**Cross-portal dependency (if any):** `OAuthScopeGuard` + `POST /v1/tasks` requires `tasks:write` for OAuth authType.

---

# Webhooks (`/v1/notifications/webhooks`)

**Auth:** `WorkspaceOrApiKeyGuard` + `OAuthScopeGuard` + `webhooks:manage` scope for API key/OAuth. JWT also accepted (skips OAuth scope check).

---
**Story ID:** API-058  
**Feature area:** Webhooks — Create (JWT happy path)  
**As an** org admin  
**I want to** register an outbound webhook  
**So that** events POST to my endpoint  

**Preconditions:** Org admin JWT; `integrations.webhooks` entitlement.

**Test steps:**
1. `POST {{baseUrl}}/v1/notifications/webhooks`  
   Body:
   ```json
   {
     "name": "QA Webhook",
     "url": "https://webhook.site/<your-uuid>",
     "secret": "whsec_test_secret_32chars_minimum",
     "events": ["task.created", "task.updated"]
   }
   ```

**Expected result:** `201`/`200` with webhook `id`.

**Cross-portal dependency (if any):** `POST /v1/notifications/webhooks`

---

**Story ID:** API-059  
**Feature area:** Webhooks — API key `webhooks:manage`  
**As an** integration  
**I want to** manage webhooks with API key scope  
**So that** automation can configure delivery  

**Preconditions:** API key including `webhooks:manage`.

**Test steps:**
1. `GET {{baseUrl}}/v1/notifications/webhooks`  
   Headers: `x-api-key: tk_live_<key>`
2. `POST {{baseUrl}}/v1/notifications/webhooks/<id>/test`

**Expected result:** `200` list; test returns HTTP status from target URL.

**Edge cases to also test:**
- API key with only `tasks:read` on webhook routes → `403 INSUFFICIENT_SCOPE`

**Cross-portal dependency (if any):** `GET /v1/notifications/webhooks`, `@AllowsApiKey('webhooks:manage')`

---

**Story ID:** API-060  
**Feature area:** Webhooks — Delivery retry  
**As an** org admin  
**I want to** retry a failed webhook delivery  
**So that** transient failures are recovered  

**Preconditions:** Webhook with failed delivery in history.

**Test steps:**
1. `GET {{baseUrl}}/v1/notifications/webhooks/<id>/deliveries`
2. `POST {{baseUrl}}/v1/notifications/deliveries/<deliveryId>/retry`

**Expected result:** Retry queued; new delivery attempt recorded.

**Cross-portal dependency (if any):** `POST /v1/notifications/deliveries/:id/retry`

---

# Agent (`/v1/agent`)

**Auth:** `AgentJwtGuard` + `MONITOR_AGENT` entitlement. `@SkipThrottle()` on controller.

---
**Story ID:** API-061  
**Feature area:** Agent — Register & config (happy path)  
**As a** desktop agent  
**I want to** register and fetch config  
**So that** monitoring policies apply  

**Preconditions:** Employee workspace JWT; org with `monitor.agent` on **non-free** plan (see `scripts/smoke-test.ts`).

**Test steps:**
1. `POST {{baseUrl}}/v1/agent/register`  
   Body: `{ "hostname": "qa-macbook.local", "agentVersion": "1.0.0" }`
2. `GET {{baseUrl}}/v1/agent/config`

**Expected result:** Both `200`; config includes policy intervals.

**Edge cases to also test:**
- Free plan without feature → **`403 FEATURE_NOT_AVAILABLE`**
- Missing `orgId` in JWT → `403 MISSING_ORG_CONTEXT`

**Cross-portal dependency (if any):** `POST /v1/agent/register`, `GET /v1/agent/config`

---

**Story ID:** API-062  
**Feature area:** Agent — Activity heartbeat  
**As a** desktop agent  
**I want to** send heartbeat pings  
**So that** live dashboard shows status  

**Preconditions:** Registered agent; active session optional.

**Test steps:**
1. `POST {{baseUrl}}/v1/agent/activity/heartbeat`  
   Body:
   ```json
   {
     "currentApp": "Cursor",
     "activityType": "active",
     "workSessionId": "<session_uuid>"
   }
   ```

**Expected result:** `200` OK response.

**Cross-portal dependency (if any):** `POST /v1/agent/activity/heartbeat`

---

**Story ID:** API-063  
**Feature area:** Agent — Activity batch idempotency  
**As a** desktop agent  
**I want to** retry the same activity batch  
**So that** duplicate uploads do not double-count  

**Preconditions:** Valid batch payload with sequence ids (VERIFY `ActivityBatchDto.records` schema).

**Test steps:**
1. `POST {{baseUrl}}/v1/agent/activity/batch` with batch payload.
2. Repeat identical batch (same sequence numbers).

**Expected result:** Second request treated as no-op or returns success without duplicate rows (agent-svc duplicate sequence handling).

**Cross-portal dependency (if any):** `POST /v1/agent/activity/batch`

---

# Support (`/v1/support`)

---
**Story ID:** API-064  
**Feature area:** Support — Create ticket (org admin)  
**As an** org admin  
**I want to** open a platform support ticket  
**So that** Taskio support helps our org  

**Preconditions:** Org admin JWT.

**Test steps:**
1. `POST {{baseUrl}}/v1/support/tickets`  
   Body:
   ```json
   {
     "subject": "API QA ticket",
     "body": "This is a test ticket created by API QA automation.",
     "priority": "normal",
     "category": "technical"
   }
   ```

**Expected result:** `201`/`200` with ticket `id`.

**Edge cases to also test:**
- `subject` shorter than 3 chars → `400`
- `body` shorter than 10 chars → `400`
- `employee` JWT → `403 FORBIDDEN`

**Cross-portal dependency (if any):** `POST /v1/support/tickets`

---

**Story ID:** API-065  
**Feature area:** Support — List tickets (all roles)  
**As an** employee  
**I want to** list org support tickets read-only  
**So that** I can see status  

**Preconditions:** Employee JWT; tickets exist.

**Test steps:**
1. `GET {{baseUrl}}/v1/support/tickets`  
   Headers: `Authorization: Bearer <employee_jwt>`

**Expected result:** `200` list (same org only). Cross-org ticket id on `GET /v1/support/tickets/:id` → **`404`**.

**Cross-portal dependency (if any):** `GET /v1/support/tickets`

---

# SCIM & compliance (`/v1/scim/v2`, `/v1/compliance`)

---
**Story ID:** API-066  
**Feature area:** SCIM — List users  
**As an** IdP provisioner  
**I want to** list SCIM users  
**So that** directory sync works  

**Preconditions:** Valid org SCIM bearer token.

**Test steps:**
1. `GET {{baseUrl}}/v1/scim/v2/Users?startIndex=1&count=100`  
   Headers: `Authorization: Bearer <scim_token>`

**Expected result:** `200` SCIM ListResponse JSON.

**Edge cases to also test:**
- Missing/invalid token → `401 Unauthorized` ("Invalid SCIM token")
- Workspace JWT on SCIM route → VERIFY: not accepted — confirm behavior before testing.

**Cross-portal dependency (if any):** SCIM token validation via `ENTERPRISE.SCIM_VALIDATE_TOKEN`

---

**Story ID:** API-067  
**Feature area:** Compliance — GDPR export request  
**As an** org admin  
**I want to** request GDPR export  
**So that** data portability requirements are met  

**Preconditions:** Org admin JWT.

**Test steps:**
1. `POST {{baseUrl}}/v1/compliance/gdpr/export`  
   Body: `{}` or per DTO (VERIFY)

**Expected result:** `200`/`202` export job started.

**Cross-portal dependency (if any):** `POST /v1/compliance/gdpr/export`

---

**Story ID:** API-068  
**Feature area:** Compliance — GDPR delete  
**As an** org admin  
**I want to** request org data deletion  
**So that** offboarding is compliant  

**Preconditions:** Org admin JWT; **use disposable test org only**.

**Test steps:**
1. `POST {{baseUrl}}/v1/compliance/gdpr/delete`  
   Body: `{ "confirm": true }` (VERIFY `GdprDeleteRequestDto`)

**Expected result:** Deletion request accepted; VERIFY downstream job behavior before testing in shared env.

**Cross-portal dependency (if any):** `POST /v1/compliance/gdpr/delete`

---

# Org rate limit & subscription states

---
**Story ID:** API-069  
**Feature area:** Rate limit — Per-org JWT throttle  
**As a** load tester  
**I want to** exceed org plan rate limit  
**So that** abuse is throttled  

**Preconditions:** Workspace JWT for org on **free** plan (300 req/min limit).

**Test steps:**
1. Send **301** authenticated `GET /v1/auth/me` requests within 60 seconds (same org JWT).

**Expected result:** Request 301 returns **`429 RATE_LIMIT_EXCEEDED`** with message `Organization rate limit exceeded (300 req/min)` and header `Retry-After: 60`.

**Cross-portal dependency (if any):** `OrgRateLimitMiddleware`

---

**Story ID:** API-070  
**Feature area:** Rate limit — API key 300/min  
**As a** load tester  
**I want to** exceed API key rate limit  
**So that** key abuse is bounded  

**Preconditions:** Valid API key with `tasks:read`.

**Test steps:**
1. Send **301** `GET /v1/tasks` with same API key within 60s.

**Expected result:** 301st returns **`429`** `API key rate limit exceeded (300 req/min)`.

**Cross-portal dependency (if any):** `ApiKeyAuthGuard.enforceRateLimit`

---

**Story ID:** API-071  
**Feature area:** Subscription — Read-only (past_due)  
**As a** security tester  
**I want to** verify write blocking on past_due subscription  
**So that** billing enforcement works  

**Preconditions:** Org JWT with `subscriptionStatus: past_due` (set via test harness or Stripe test clock).

**Test steps:**
1. `GET /v1/tasks` → expect `200`
2. `POST /v1/tasks` with valid body → expect **`403 SUBSCRIPTION_READ_ONLY`**

**Expected result:** Reads allowed; writes blocked per `EntitlementGuard`.

**Cross-portal dependency (if any):** JWT subscription claim / billing sync

---

**Story ID:** API-072  
**Feature area:** Subscription — Suspended tenant  
**As a** security tester  
**I want to** verify suspended org cannot use APIs  
**So that** churned customers are blocked  

**Preconditions:** Org with `TENANT_SUSPENDED` / suspended subscription status in JWT.

**Test steps:**
1. `GET /v1/auth/me` or `GET /v1/tasks`

**Expected result:** **`403 TENANT_SUSPENDED`** (or `SUBSCRIPTION_INACTIVE` — VERIFY exact code from JWT state).

**Cross-portal dependency (if any):** `EntitlementGuard`

---

# Search, screenshots, misc

---
**Story ID:** API-073  
**Feature area:** Search — Workspace search  
**As a** workspace member  
**I want to** search across entities  
**So that** global search works  

**Preconditions:** Workspace JWT.

**Test steps:**
1. `GET {{baseUrl}}/v1/search?q=qa&limit=20`  
   Headers: `Authorization: Bearer <workspace_jwt>`

**Expected result:** `200` with ranked results.

**Edge cases to also test:**
- API key without route allowance → use JWT only (`WorkspaceOrApiKeyGuard` on search — VERIFY API key support)

**Cross-portal dependency (if any):** `GET /v1/search`

---

**Story ID:** API-074  
**Feature area:** Screenshots — Upload (multipart)  
**As a** desktop agent  
**I want to** upload a screenshot  
**So that** monitoring captures are stored  

**Preconditions:** Workspace JWT; `monitor.screenshots`; multipart client.

**Test steps:**
1. `POST {{baseUrl}}/v1/screenshots/upload`  
   Headers: `Authorization: Bearer <jwt>`  
   Content-Type: `multipart/form-data`  
   Fields: `screenshot` (file), `capturedAt` (ISO datetime), `windowTitle`, `checksum`

**Expected result:** `200` with screenshot metadata `id`.

**Cross-portal dependency (if any):** `POST /v1/screenshots/upload`

---

**Story ID:** API-075  
**Feature area:** Screenshots — Signed serve URL  
**As a** client displaying thumbnails  
**I want to** fetch image via signed query params  
**So that** images load without JWT on img src  

**Preconditions:** Valid signed URL from list response (`path`, `sig`, `exp`, `uid` query params).

**Test steps:**
1. `GET {{baseUrl}}/v1/screenshots/serve?path=screenshots/...&sig=...&exp=...&uid=...`

**Expected result:** `200` image binary. Expired `exp` → `401`; tampered `sig` → `401`.

**Cross-portal dependency (if any):** `GET /v1/screenshots/serve` (no JWT; HMAC validation)

---

# Coverage checklist by domain

| Domain | Happy | 401 | Cross-org 404 | Role 403 | Validation 400 | Quota/entitlement | Rate limit | Idempotency | Multi-auth |
|--------|-------|-----|---------------|------------|----------------|-------------------|------------|-------------|------------|
| auth | API-001,002 | API-002 | — | — | API-001 | — | API-003 | — | API-008 platform |
| users/teams | API-009,010,013 | API-009 | API-011 | API-010,012 | API-010 | API-010 seats | API-069 | — | — |
| tasks | API-014 | API-020 | API-018 | API-019 | API-014 | API-014 | API-070 | — | API-015,016,017 |
| projects | API-021 | — | API-023 | API-021 | API-021 | API-021 | API-069 | — | API-022 |
| time | API-025,026 | — | VERIFY | API-027 | API-026 | API-025 | API-069 | — | — |
| billing | API-029-032 | API-031 | — | API-031 | API-030,032 | — | — | API-033 | — |
| reports | API-034,036 | — | API-035 | API-035 | VERIFY export | API-034 | — | — | — |
| admin | API-037-040 | — | VERIFY agents | API-038,039 | — | API-039 | — | — | — |
| platform | API-041-044 | API-041 | — | API-043 | API-043 | — | — | — | API-008 |
| comm | API-045 | — | API-046 | — | — | API-045 | — | — | — |
| notion | API-048,050 | — | VERIFY | — | — | API-048 | API-049 | — | — |
| meetings | API-051,053 | — | VERIFY | — | API-051 | API-051 | API-052 | — | API-052 public |
| integrations/oauth | API-054,056 | API-055 | — | API-054 | API-056 | — | API-070 | — | API-015-017,057 |
| webhooks | API-058 | — | VERIFY | — | — | API-058 | — | API-060 retry | API-059 |
| agent | API-061,062 | — | — | — | — | API-061 | skipped @SkipThrottle | API-063 | — |
| support | API-064,065 | — | API-065 | API-064 | API-064 | — | — | — | — |
| scim/compliance | API-066,067 | API-066 | — | API-067 | API-068 | — | — | — | SCIM token |
| subscription | — | — | — | — | — | API-071,072 | API-069,070 | — | — |

---

*End of document. Total stories: API-001 through API-075. Re-run against target environment; VERIFY markers require confirmation in staging before formal sign-off.*

# Frontend Integration — Master Index

Professional handoff for frontend engineers integrating **Taskio** with the RWPTMS backend.

This folder is the **single entry point** for building:

| Application | URL | API base | Doc |
|-------------|-----|----------|-----|
| **Customer workspace** (SaaS user portal) | `https://{slug}.taskio.digital` | `/v1/*` | [01-CUSTOMER-WORKSPACE-PORTAL.md](./01-CUSTOMER-WORKSPACE-PORTAL.md) |
| **Taskio platform admin** (internal staff) | `https://admin.taskio.digital` | `/v1/platform/*` | [02-TASKIO-PLATFORM-ADMIN-PORTAL.md](./02-TASKIO-PLATFORM-ADMIN-PORTAL.md) |
| **Desktop agent** (Flutter) | N/A | `/v1/agent/*` | [apps/agent-svc/customer-portal.md](./apps/agent-svc/customer-portal.md) |

---

## Start here

1. **[05-API-REQUEST-RESPONSE-GUIDE.md](./05-API-REQUEST-RESPONSE-GUIDE.md)** — Envelope, errors, headers, and how to parse every response in the frontend.
2. **[api-reference/](./api-reference/)** — Per-app endpoint contracts: **request body**, **query params**, and **response `data`** shapes. One file per backend service (auth-svc, user-svc, task-svc, billing-svc, platform-svc, …). Whole platform plane: [platform-admin-api.md](./api-reference/platform-admin-api.md).
3. **[00-ARCHITECTURE-ROLES-AND-AUTH.md](./00-ARCHITECTURE-ROLES-AND-AUTH.md)** — Two auth planes, JWT shapes, org vs platform roles, project membership, entitlements.
4. **Company admin portal (finish this first):**
   - **[03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](./03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md)** — Phased build order (what to build first)
   - **[04-PLATFORM-ADMIN-USER-STORIES.md](./04-PLATFORM-ADMIN-USER-STORIES.md)** — User stories with acceptance criteria
   - **[02-TASKIO-PLATFORM-ADMIN-PORTAL.md](./02-TASKIO-PLATFORM-ADMIN-PORTAL.md)** — Route map
5. **Customer workspace portal:**
   - [01-CUSTOMER-WORKSPACE-PORTAL.md](./01-CUSTOMER-WORKSPACE-PORTAL.md) — Route map, roles
   - **[08-PM-PHASE-0-1-PORTAL-HANDOFF.md](./08-PM-PHASE-0-1-PORTAL-HANDOFF.md)** — **Send to FE for PM:** Phase 0–1 APIs (epics roll-up, labels, mentions, agile charts, automations, saved views, WS fixes) + screen specs + QA checklist
   - **[09-PM-PHASE-2-PORTAL-HANDOFF.md](./09-PM-PHASE-2-PORTAL-HANDOFF.md)** — **Send to FE for planning:** roadmap, milestones, risks, Gantt/schedule, critical path, capacity, project health
   - **[10-PM-SUBTASKS-PORTAL-HANDOFF.md](./10-PM-SUBTASKS-PORTAL-HANDOFF.md)** — **Send to FE for hierarchy:** create subtasks only from parent panel; board/backlog/Gantt rules (cleaner than Jira)
   - **[11-PM-PORTAL-COMPLETENESS.md](./11-PM-PORTAL-COMPLETENESS.md)** — **FE Done checklist** for Phases 0–2 (hierarchy, fields URL, roadmap/gantt, known non-bugs)
   - **[12-TIME-PHASE-3-PORTAL-HANDOFF.md](./12-TIME-PHASE-3-PORTAL-HANDOFF.md)** — **Send to FE for time:** timesheets submit/approve, rate cards, utilization, planned vs actual, privacy modes
   - **[07-PORTFOLIO-AND-PAYMENT-PAGES.md](./07-PORTFOLIO-AND-PAYMENT-PAGES.md)** — **Send to FE for billing:** portfolio Pricing, portal Settings → Billing, Stripe Checkout/Portal redirects (Professional → `team`), JWT refresh, payment-failure UX
   - **[06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md](./06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md)** — Phased plan: usage meters, quota locks, upgrade UX (inside workspace)
6. Open **per-service docs** under [`apps/`](./apps/) — each has `customer-portal.md` + `platform-admin-portal.md`.

---

## Per-microservice frontend guides

Each service has **two detailed docs** — one per portal:

| Pattern | Portal |
|---------|--------|
| `apps/{service}/customer-portal.md` | SaaS workspace (`{slug}.taskio.digital`) |
| `apps/{service}/platform-admin-portal.md` | Taskio staff admin (`admin.taskio.digital`) |

**Full index:** [apps/README.md](./apps/README.md)

| Service | Customer SaaS | Platform admin |
|---------|---------------|----------------|
| gateway | [customer-portal](./apps/gateway/customer-portal.md) | [platform-admin-portal](./apps/gateway/platform-admin-portal.md) |
| auth-svc | [customer-portal](./apps/auth-svc/customer-portal.md) | [platform-admin-portal](./apps/auth-svc/platform-admin-portal.md) |
| user-svc | [customer-portal](./apps/user-svc/customer-portal.md) | [platform-admin-portal](./apps/user-svc/platform-admin-portal.md) |
| project-svc | [customer-portal](./apps/project-svc/customer-portal.md) | [platform-admin-portal](./apps/project-svc/platform-admin-portal.md) |
| task-svc | [customer-portal](./apps/task-svc/customer-portal.md) | [platform-admin-portal](./apps/task-svc/platform-admin-portal.md) |
| time-svc | [customer-portal](./apps/time-svc/customer-portal.md) | [platform-admin-portal](./apps/time-svc/platform-admin-portal.md) |
| agent-svc | [customer-portal](./apps/agent-svc/customer-portal.md) | [platform-admin-portal](./apps/agent-svc/platform-admin-portal.md) |
| screenshot-svc | [customer-portal](./apps/screenshot-svc/customer-portal.md) | [platform-admin-portal](./apps/screenshot-svc/platform-admin-portal.md) |
| report-svc | [customer-portal](./apps/report-svc/customer-portal.md) | [platform-admin-portal](./apps/report-svc/platform-admin-portal.md) |
| notif-svc | [customer-portal](./apps/notif-svc/customer-portal.md) | [platform-admin-portal](./apps/notif-svc/platform-admin-portal.md) |
| admin-svc | [customer-portal](./apps/admin-svc/customer-portal.md) | [platform-admin-portal](./apps/admin-svc/platform-admin-portal.md) |
| comm-svc | [customer-portal](./apps/comm-svc/customer-portal.md) | [platform-admin-portal](./apps/comm-svc/platform-admin-portal.md) |
| notion-svc | [customer-portal](./apps/notion-svc/customer-portal.md) | [platform-admin-portal](./apps/notion-svc/platform-admin-portal.md) |
| meeting-svc | [customer-portal](./apps/meeting-svc/customer-portal.md) | [platform-admin-portal](./apps/meeting-svc/platform-admin-portal.md) |
| billing-svc | [customer-portal](./apps/billing-svc/customer-portal.md) | [platform-admin-portal](./apps/billing-svc/platform-admin-portal.md) |
| compliance-svc | [customer-portal](./apps/compliance-svc/customer-portal.md) | [platform-admin-portal](./apps/compliance-svc/platform-admin-portal.md) |
| support-svc | [customer-portal](./apps/support-svc/customer-portal.md) | [platform-admin-portal](./apps/support-svc/platform-admin-portal.md) |
| platform-svc | [customer-portal](./apps/platform-svc/customer-portal.md) | [platform-admin-portal](./apps/platform-svc/platform-admin-portal.md) |
| ws-gateway | [customer-portal](./apps/ws-gateway/customer-portal.md) | [platform-admin-portal](./apps/ws-gateway/platform-admin-portal.md) |

---

## Existing deep-dive API docs

These complement the guides above with request/response examples:

| Area | Doc |
|------|-----|
| Common types & errors | [api/00-common-types.md](../api/00-common-types.md) |
| Auth | [api/01-auth.md](../api/01-auth.md) |
| Users | [api/02-users.md](../api/02-users.md) |
| Projects | [api/03-projects.md](../api/03-projects.md) |
| Tasks | [api/04-tasks.md](../api/04-tasks.md) |
| Time | [api/05-time.md](../api/05-time.md) |
| Billing | [api/32-billing-frontend-integration.md](../api/32-billing-frontend-integration.md) |
| **Billing UX (all planes)** | **[07-PORTFOLIO-AND-PAYMENT-PAGES.md](./07-PORTFOLIO-AND-PAYMENT-PAGES.md)** — portfolio + portal + admin |
| Multi-org login | [api/36-multi-org-login.md](../api/36-multi-org-login.md) |
| Communication | [api/26-communication-frontend-integration.md](../api/26-communication-frontend-integration.md) |
| Notion | [api/28-notion-frontend-integration.md](../api/28-notion-frontend-integration.md) |
| Meetings | [api/31-meetings-frontend-integration.md](../api/31-meetings-frontend-integration.md) |
| Permissions | [PERMISSION_MATRIX.md](../PERMISSION_MATRIX.md) |
| OpenAPI / codegen | [API_FOR_FRONTEND.md](../API_FOR_FRONTEND.md) |

**Swagger (running gateway):** `GET /api/docs` · `GET /api/docs-json`

---

## Recommended implementation order (customer portal)

| Phase | Modules | Why |
|-------|---------|-----|
| **P0** | Auth, users, projects, tasks | Core PM — unblock everything |
| **P1** | Billing, entitlements, admin policies | SaaS monetization & org settings |
| **P2** | Time, agent, screenshots, reports | HR / productivity |
| **P3** | Comm, meetings, notion, notifications | Collaboration |
| **P4** | Search, views, dashboards, insights, compliance | Power features & enterprise |

---

## Senior engineer conventions

### API client layer

```
src/
  api/
    client.ts          # axios/fetch + interceptors (Bearer, refresh, requestId)
    auth.ts
    projects.ts
    tasks.ts
    ...
  auth/
    session.ts         # token storage, jwt-decode, entitlements helpers
    guards.tsx         # RoleGuard, EntitlementGuard, AuthGuard
  features/            # one folder per product area
```

### Every protected request

```http
Authorization: Bearer <workspace_access_token>
```

Workspace tokens must have `aud: "workspace"`. Platform admin tokens must have `aud: "platform"`. **Never mix them.**

### Response envelope

```json
{ "data": { ... }, "meta": { ... }, "requestId": "..." }
```

Errors: HTTP 4xx/5xx with `{ "code": "...", "message": "..." }`.

### Role checks (customer plane)

| Check | Use when |
|-------|----------|
| `role === 'org_admin'` | Billing, compliance, destructive org settings |
| `['manager','org_admin'].includes(role)` | Admin area, team reports, user invites |
| `role === 'employee'` | Employee-only routes (`/employee/*`) |
| Project capability | Task mutations — backend enforces; UI can pre-hide |

### Feature gating

Decode JWT `entitlements: string[]` and hide nav + show upgrade CTAs. Server still enforces — handle `403` with `code: FEATURE_NOT_ENTITLED`.

---

## Two portals — do not merge

```mermaid
flowchart TB
  subgraph customer [Customer Workspace SPA]
    CW["{slug}.taskio.digital"]
    API1["/v1/*"]
    JWT1["aud=workspace\nrole=employee|manager|org_admin"]
  end

  subgraph platform [Taskio Admin SPA]
    PA["admin.taskio.digital"]
    API2["/v1/platform/*"]
    JWT2["aud=platform\nrole=platform_admin|platform_support"]
  end

  GW[API Gateway]
  CW --> API1 --> GW
  PA --> API2 --> GW
```

Build **two separate frontends** (or two apps in a monorepo). Shared UI components are fine; **do not share auth state or API clients** between planes.

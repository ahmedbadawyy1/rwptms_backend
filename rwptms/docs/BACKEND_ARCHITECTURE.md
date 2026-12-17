# RWPTMS Backend — Architecture & System Overview

**Product:** Taskio (RWPTMS) — Remote Workforce Productivity & Task Management System  
**Stack:** NestJS monorepo, PostgreSQL (database-per-service), NATS, Redis, MinIO, LiveKit, Stripe  
**Audience:** Engineers, DevOps, product — anyone who needs to understand what lives in this repository

---

## 1. What this backend is

This repository is the **server-side** of Taskio: a multi-tenant SaaS platform for remote and hybrid teams. It provides:

| Capability | Description |
|------------|-------------|
| **Identity & orgs** | Signup, login, MFA, multi-org membership, invitations |
| **Project management** | Projects, Kanban, sprints, epics, tasks, workflows |
| **Time & attendance** | Work sessions, breaks, task timers, shifts, leave |
| **Workforce monitoring** | Desktop agent, activity logs, screenshots, policies |
| **Reporting** | Productivity analytics, KPIs, exports |
| **Communication** | Channels, DMs, voice rooms (LiveKit) |
| **Meetings** | Scheduled video calls with guest join links |
| **Notion-style wiki** | Block editor pages, sharing, collaborators |
| **SaaS billing** | Plans, Stripe checkout/portal, entitlements, usage quotas |
| **Platform operations** | Tenant provisioning, operator auth, coupons, analytics |
| **Support** | Customer tickets + platform operator queue |

**Clients** that consume this API:

- Customer workspace portal (React) — `{slug}.taskio.digital`
- Taskio admin portal (React) — `admin.taskio.digital` → `/v1/platform/*`
- Desktop agent (Flutter), mobile app (Flutter)
- Public/guest flows (meeting join, notion share links)

**API entry point:** HTTP gateway on port **3000** (`/v1/*`).  
**Interactive docs:** `GET /api/docs` (Swagger), `GET /api/docs-json` (OpenAPI JSON).

---

## 2. High-level architecture

```mermaid
flowchart TB
  subgraph clients [Clients]
    Portal[Workspace Portal]
    Admin[Taskio Admin Portal]
    Agent[Desktop Agent]
    Mobile[Mobile App]
  end

  subgraph edge [Edge]
    GW[API Gateway :3000]
    WS[ws-gateway :3011/3013]
    BL[billing-svc HTTP :3020<br/>Stripe webhooks]
  end

  subgraph bus [Message bus]
    NATS[NATS :4222]
  end

  subgraph core [Domain microservices]
    AUTH[auth-svc]
    USER[user-svc]
    PROJ[project-svc]
    TASK[task-svc]
    TIME[time-svc]
    ADM[admin-svc]
    AGT[agent-svc]
    SCR[screenshot-svc]
    RPT[report-svc]
    NTF[notif-svc]
    COM[comm-svc]
    NOT[notion-svc]
    MTG[meeting-svc]
  end

  subgraph saas [SaaS services]
    BILL[billing-svc]
    PLAT[platform-svc]
    SUP[support-svc]
    CMP[compliance-svc]
  end

  subgraph infra [Infrastructure]
    PG_AUTH[(postgres-auth)]
    PG_USERS[(postgres-users)]
    PG_PROJECTS[(postgres-projects)]
    PG_TASKS[(postgres-tasks)]
    PG_TIME[(postgres-time)]
    PG_ADMIN[(postgres-admin)]
    PG_AGENT[(postgres-agent)]
    PG_SCREEN[(postgres-screenshots)]
    PG_REPORT[(postgres-reports)]
    PG_NOTIF[(postgres-notif)]
    PG_COMM[(postgres-comm)]
    PG_NOTION[(postgres-notion)]
    PG_MEET[(postgres-meeting)]
    PG_BILL[(postgres-billing)]
    PG_PLAT[(postgres-platform)]
    PG_SUP[(postgres-support)]
    PG_CMP[(postgres-compliance)]
    REDIS[(Redis)]
    MINIO[(MinIO / S3)]
    MEILI[(Meilisearch)]
    LK[LiveKit]
    STRIPE[Stripe]
  end

  Portal --> GW
  Admin --> GW
  Agent --> GW
  Mobile --> GW
  Portal --> WS
  STRIPE --> BL

  GW --> NATS
  BL --> NATS
  WS --> NATS

  NATS --> AUTH & USER & PROJ & TASK & TIME & ADM & AGT & SCR & RPT & NTF & COM & NOT & MTG & BILL & PLAT & SUP & CMP

  AUTH --> PG_AUTH
  USER --> PG_USERS
  PROJ --> PG_PROJECTS
  TASK --> PG_TASKS
  TIME --> PG_TIME
  ADM --> PG_ADMIN
  AGT --> PG_AGENT
  SCR --> PG_SCREEN
  RPT --> PG_REPORT
  NTF --> PG_NOTIF
  COM --> PG_COMM
  NOT --> PG_NOTION
  MTG --> PG_MEET
  BILL --> PG_BILL
  PLAT --> PG_PLAT
  SUP --> PG_SUP
  CMP --> PG_CMP

  GW --> MINIO
  GW --> MEILI
  COM --> LK
  MTG --> LK
  GW --> REDIS
  BILL --> STRIPE
```

### Design principles

1. **API Gateway pattern** — Clients talk only to the gateway (and ws-gateway for realtime). No direct service exposure.
2. **Database per service** — Each microservice owns its PostgreSQL schema; no shared tables across services.
3. **NATS request/reply** — Gateway calls services via `@MessagePattern` handlers (`libs/shared/src/events/nats-patterns.ts`).
4. **NATS pub/sub events** — Cross-service notifications (e.g. entitlement cache invalidation, org lifecycle).
5. **Multi-tenancy** — Almost all data is scoped by `orgId`. Workspace JWT carries `orgId`, `role`, `entitlements[]`. Phase 0 hardening enforces `aud: workspace` on all `/v1/*` customer routes and org-scoped reads in task, comm, and project services.
6. **Two security planes** — Customer workspace (`aud: workspace`) vs platform operators (`aud: platform`); tokens are not interchangeable.
7. **Rate limiting** — Global IP throttle (1000 req / 15 min) plus per-org Redis sliding window (300–10k req/min by plan tier).

---

## 3. Repository layout

```
rwptms/
├── apps/                    # NestJS applications (19 microservices + gateway)
│   ├── gateway/             # HTTP API, auth guards, Swagger, file uploads
│   ├── auth-svc/            # Credentials, sessions, MFA, JWT, Enterprise SSO/SCIM
│   ├── user-svc/            # Orgs, users, teams, invites, legal_hold, GDPR data handlers
│   ├── project-svc/         # Projects, boards, sprints, epics
│   ├── task-svc/            # Tasks, comments, attachments metadata
│   ├── time-svc/            # Work sessions, timers, breaks, shifts
│   ├── admin-svc/           # Monitoring policy, audit logs
│   ├── agent-svc/           # Agent registration, heartbeats, versions
│   ├── screenshot-svc/      # Screenshot metadata and retrieval
│   ├── report-svc/          # Analytics aggregates, exports
│   ├── notif-svc/           # In-app notifications, email hooks
│   ├── comm-svc/            # Channels, messages, voice rooms
│   ├── notion-svc/          # Wiki pages, blocks, shares
│   ├── meeting-svc/         # Scheduled meetings, LiveKit tokens, chat/attachments
│   ├── collab-svc/          # Whiteboard + live-doc WebSocket sync
│   ├── billing-svc/         # Plans, Stripe, entitlements, quotas
│   ├── platform-svc/        # Operator auth, tenant provision, audit
│   ├── support-svc/         # Support tickets and messages
│   ├── compliance-svc/      # GDPR export orchestrator, delete saga jobs
│   └── ws-gateway/          # Socket.IO realtime fan-out
├── libs/
│   └── shared/              # DTOs, guards, NATS patterns, error codes
├── admin-portal/            # Taskio operator React SPA (not a Nest app)
├── docs/                    # API guides, deployment, this document
├── scripts/                 # Migrations runner, provisioning, backfills
├── docker-compose.yml       # Local infra (Postgres, NATS, Redis, MinIO, LiveKit)
├── docker-compose.prod.yml  # Full production stack in Docker
└── package.json             # pnpm workspace root
```

---

## 4. Microservices reference

| # | Service | Database | Local DB port | Responsibility |
|---|---------|----------|---------------|----------------|
| 1 | **gateway** | — | — | REST `/v1/*`, JWT validation, entitlement/quota guards, Swagger, S3 uploads |
| 2 | **auth-svc** | `rwptms_auth` | 5433 | Login, register, MFA, refresh, multi-org login sessions |
| 3 | **user-svc** | `rwptms_users` | 5434 | Organizations, users, teams, invites, org settings |
| 4 | **project-svc** | `rwptms_projects` | 5435 | Projects, Kanban columns, sprints, epics, workflow |
| 5 | **task-svc** | `rwptms_tasks` | 5436 | Tasks, state machine, comments, dependencies |
| 6 | **time-svc** | `rwptms_time` | 5437 | Check-in/out, work sessions, task timers, leave, shifts |
| 7 | **admin-svc** | `rwptms_admin` | 5442 | Monitoring policies, screenshot rules, audit trail |
| 8 | **agent-svc** | `rwptms_agent` | 5438 | Desktop agent tokens, heartbeats, app activity ingest |
| 9 | **screenshot-svc** | `rwptms_screenshots` | 5439 | Screenshot records, policy enforcement metadata |
| 10 | **report-svc** | `rwptms_reports` | 5440 | Productivity scores, team KPIs, export jobs |
| 11 | **notif-svc** | `rwptms_notif` | 5441 | Notification inbox, read state, delivery |
| 12 | **comm-svc** | `rwptms_comm` | 5443 | Slack-like channels, messages, reactions, voice |
| 13 | **notion-svc** | `rwptms_notion` | 5444 | Block editor pages, folders, collaborators |
| 14 | **meeting-svc** | `rwptms_meeting` | 5445 | Meetings, invites, LiveKit room tokens, guest join, chat/attachments |
| 15 | **collab-svc** | `rwptms_collab` | 5446 | Whiteboard + live-doc collaborative sessions (WS :3025) |
| 16 | **billing-svc** | `rwptms_billing` | 5455 | Plans, subscriptions, Stripe, coupons, quotas, invoices |
| 17 | **platform-svc** | `rwptms_platform` | 5456 | Platform operators, tenant provisioning, platform audit |
| 18 | **support-svc** | `rwptms_support` | 5457 | Support tickets, threaded messages, operator assignment |
| 19 | **compliance-svc** | `rwptms_compliance` | 5458 | GDPR export jobs, delete saga, platform approval workflow |
| 20 | **ws-gateway** | — | 3011/3013 | Socket.IO — realtime events to connected clients |

> **Note:** `support-svc` and `compliance-svc` are included in both local and production Docker compose files.

**Shared infrastructure (not Nest apps):**

| Component | Port | Role |
|-----------|------|------|
| NATS | 4222 | Inter-service RPC and events |
| Redis | 6379 | Caching, rate limits, session helpers |
| MinIO | 9000/9001 | Object storage (screenshots, avatars, notion images) |
| LiveKit | 7880 | WebRTC voice/video (comm + meetings) |
| MailHog | 1025/8025 | Local email capture (dev) |

---

## 5. Two API planes

### 5.1 Workspace plane (customers)

- **Base path:** `/v1/*` (except public routes)
- **JWT:** `aud: "workspace"`, includes `orgId`, `userId`, `role`, `entitlements[]`, `orgPlan`, `quotas`
- **Roles:** `employee`, `manager`, `org_admin`
- **Tenant URL:** `{slug}.taskio.digital` (resolved by gateway middleware)

Typical flows: login → work sessions → tasks → billing settings.

### 5.2 Platform plane (Taskio staff)

- **Base path:** `/v1/platform/*`
- **JWT:** `aud: "platform"`, operator `role`: `platform_admin` | `platform_support`
- **Login:** `POST /v1/platform/auth/login`
- **Never** accepted on workspace routes (and vice versa)

Capabilities: provision tenants, manage plans/features, coupons, support queue, analytics.

### 5.3 Public / unauthenticated routes

Examples:

- `GET /v1/billing/plans` — pricing page
- `POST /v1/auth/register`, `POST /v1/auth/login`
- `GET /v1/meetings/public/:token` — guest meeting join
- Notion public share pages

---

## 6. Gateway — HTTP surface

The gateway (`apps/gateway`) is the only HTTP API most clients see. It:

1. Validates JWT (workspace or platform strategy)
2. Applies `RolesGuard`, `EntitlementGuard`, `TenantActiveGuard`, `QuotaGuard`
3. Forwards work to microservices via NATS `ClientProxy`
4. Handles multipart uploads (screenshots, avatars, task attachments, notion images) to MinIO/S3
5. Publishes Swagger at `/api/docs`

### Controller map (by Swagger tag)

| Tag / area | Controller path | Microservice(s) |
|------------|-----------------|-----------------|
| Auth | `/v1/auth/*` | auth-svc, user-svc, billing-svc |
| Users | `/v1/users/*`, `/v1/organizations/*` | user-svc |
| Projects | `/v1/projects/*` | project-svc |
| Tasks | `/v1/tasks/*` | task-svc |
| Time | `/v1/time/*`, `/v1/sessions/*` | time-svc |
| Agent | `/v1/agent/*` | agent-svc |
| Activity | `/v1/activity/*` | agent-svc, time-svc |
| Screenshots | `/v1/screenshots/*` | screenshot-svc |
| Reports | `/v1/reports/*` | report-svc |
| Notifications | `/v1/notifications/*` | notif-svc |
| Admin | `/v1/admin/*` | admin-svc |
| Monitoring | `/v1/monitoring/*` | admin-svc, agent-svc |
| Communication | `/v1/comm/*` | comm-svc |
| Notion | `/v1/notion/*` | notion-svc |
| Meetings | `/v1/meetings/*` | meeting-svc |
| Billing | `/v1/billing/*` | billing-svc |
| Support | `/v1/support/*` | support-svc |
| Compliance | `/v1/compliance/*` | compliance-svc |
| Enterprise | `/v1/enterprise/*` | auth-svc (IdP config), user-svc (custom domain) |
| SCIM | `/v1/scim/v2/*` | auth-svc (SCIM token + user sync) |
| Plan Builder | `/v1/super-admin/*` | billing-svc (legacy path) |
| Platform Auth | `/v1/platform/auth/*` | platform-svc |
| Platform Tenants | `/v1/platform/tenants/*` | platform-svc, user-svc, billing-svc |
| Platform Compliance | `/v1/platform/compliance/*` | compliance-svc |
| Platform Plans | `/v1/platform/plans/*` | billing-svc |
| Platform Coupons | `/v1/platform/coupons/*` | billing-svc |
| Platform Analytics | `/v1/platform/analytics` | billing-svc, user-svc |
| Platform Support | `/v1/platform/support/*` | support-svc |

Full OpenAPI spec is generated at runtime — always prefer `/api/docs` over this table for exact paths.

---

## 7. Shared library (`libs/shared`)

Used by every app. Key modules:

| Module | Purpose |
|--------|---------|
| `events/nats-patterns.ts` | All NATS subject names (`auth.login`, `billing.get_usage`, …) |
| `entitlements/` | `EntitlementGuard`, `@RequiresFeature`, `FeatureKey` enum, quota guards |
| `guards/` | JWT, roles, platform roles |
| `constants/error-codes.constants.ts` | Stable API error codes (`QUOTA_EXCEEDED`, `FEATURE_NOT_AVAILABLE`, …) |
| `interfaces/` | `IAuthUser`, `IPlatformRequestUser`, JWT payload types |
| `filters/` | Global exception filter, RPC error mapping |
| `interceptors/` | Request ID, audit, timeout |

### Feature keys (plan entitlements)

Plans include features identified by stable keys, e.g.:

- `core.pm`, `pm.scrum`, `pm.epics`
- `hr.attendance`, `hr.leave`, `hr.shifts`
- `monitor.agent`, `monitor.screenshots`
- `reports.productivity`, `reports.exports`
- `collab.voice`, `collab.meetings`, `collab.meetings.chat|recording|attachments|whiteboard|livedoc|reactions`, `workspace.notion`
- `security.mfa`, `security.sso`, `security.audit`
- `integrations.webhooks`

Gateway routes use `@RequiresFeature(FeatureKey.…)` so unpaid plans get `403 FEATURE_NOT_AVAILABLE`.

---

## 8. SaaS & billing architecture

```mermaid
sequenceDiagram
  participant Portal
  participant GW as Gateway
  participant Bill as billing-svc
  participant Stripe
  participant Auth as auth-svc

  Portal->>GW: POST /v1/billing/checkout
  GW->>Bill: CREATE_CHECKOUT_SESSION
  Bill->>Stripe: Create session
  Stripe-->>Portal: Redirect to checkout
  Stripe->>Bill: Webhook checkout.completed
  Bill->>Bill: Update org_subscription
  Bill-->>Auth: Invalidate entitlement cache
  Portal->>GW: POST /v1/auth/refresh
  GW->>Auth: Refresh with new entitlements
```

**billing-svc** owns:

- `plans`, `plan_features`, `plan_pricing`, `plan_offers` (coupons)
- `org_subscriptions`, `org_feature_overrides`, `enterprise_licenses`
- `org_usage_snapshots`, `org_addon_purchases` (metering)
- Stripe customer/subscription sync via webhooks (`POST :3020/webhooks/stripe`)

**Quota engine** (`QuotaService`):

- `GET /v1/billing/usage` — seats, projects, storage, metered features
- `billing.check_quota` / `billing.record_usage` — called from project-svc, meeting-svc
- Hard limits return `403` with codes like `PROJECT_LIMIT_REACHED`, `FEATURE_LIMIT_REACHED`

**platform-svc** owns:

- `platform_operators` — Taskio staff accounts (separate from customer users)
- Tenant provisioning workflow (org + admin user + subscription)
- Platform audit log entries

**support-svc** owns:

- `support_tickets`, `support_messages`
- Customer API (`/v1/support/*`) and operator API (`/v1/platform/support/*`)

---

## 9. Realtime architecture

**ws-gateway** subscribes to NATS events and pushes to Socket.IO rooms keyed by `userId` / `orgId`.

Typical realtime events:

- Work session check-in/out
- Task board updates
- New notifications
- Communication messages
- Meeting participant changes

Clients connect to `ws-gateway` (not the HTTP gateway). Production: `wss://ws.taskio.digital`.

---

## 10. Storage

| Data type | Storage |
|-----------|---------|
| Relational data | PostgreSQL per service |
| Screenshots, avatars, attachments | MinIO/S3 (signed URLs via gateway) |
| Notion images | MinIO/S3 |
| Session/cache | Redis |
| Billing records | Stripe (invoices, payment methods) |

---

## 11. API conventions

### Request / response envelope

```json
{
  "success": true,
  "data": { },
  "meta": { "page": 1, "perPage": 20, "total": 100 },
  "requestId": "uuid"
}
```

Errors:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable message",
    "requestId": "uuid",
    "details": { },
    "feature": "collab.meetings",
    "upgradeUrl": "https://acme.taskio.digital/settings/billing"
  }
}
```

### Versioning

All routes are under **`/v1`** (URI versioning).

### Authentication headers

```
Authorization: Bearer <access_token>
```

Platform routes require a platform JWT from `POST /v1/platform/auth/login`.

---

## 12. Deployment modes

| Mode | Compose file | Use case |
|------|--------------|----------|
| **Hybrid dev** | `docker-compose.yml` (infra only) | Hot-reload Nest apps on host; see `README.md` |
| **Full Docker** | `docker-compose.prod.yml` | Production-like local or server deploy |

Environment flag `DEPLOYMENT_MODE=cloud_saas` enables SaaS-specific behavior (billing, tenant tiers).

---

## 13. Admin portal (in this repo)

`admin-portal/` is a **React + Vite** SPA for Taskio operators:

- Login against `/v1/platform/auth/login`
- Tenants, plans, features, subscriptions, coupons, support queue
- Dev: http://localhost:5174

It is **not** bundled into the Nest gateway Docker image.

---

## 14. What is complete vs stub

| Area | Status |
|------|--------|
| Core PM, time, agent, reports | Production-ready (tenant isolation hardened Phase 0) |
| Comm, notion, meetings | Production-ready (comm pin/channel org checks Phase 0) |
| Multi-org login, workspace JWT | Complete — `aud: workspace` enforced on customer routes |
| Stripe billing, entitlements, usage API | Complete — refresh refetches billing claims; `invoice.paid` invalidates entitlements |
| Platform tenant provision | Complete |
| Support tickets | Complete (local + prod Docker) |
| Customer audit trail | Complete — semantic events on auth, user admin, billing, project, compliance; export + 90-day retention |
| GDPR export/delete | Complete — zip bundle per service + manifest; delete saga with anonymize/hard-delete modes, platform audit on complete/fail |
| Enterprise OIDC SSO | Complete — OIDC + SAML ACS; JIT provisioning |
| SCIM 2.0 | Complete — Users + Groups via org bearer token (`security.sso` feature) |
| Per-org rate limits | Redis sliding window by plan tier |
| API keys + OAuth2 PKCE | Complete — workspace integrations |
| Backup / DR | `backup-cron` enabled in prod compose; drill log template in `docs/ops/dr-drill-log.md` |
| Phase 4 parity (API) | Custom fields, saved views, project templates, Gantt schedule API, Meilisearch + `/v1/search`, automation builder, recurring tasks |
| Phase 4 differentiators | Timer→worklog sync, meeting task links, execution score KPI, on-demand standup summaries (`/v1/insights`) |
| Swagger / OpenAPI | Complete for SaaS endpoints |
| Overage billing automation | Foundation in schema; not fully productized |

**Operational:** NATS port 4222 must stay on private network only — see [`deployment/ubuntu-production.md`](deployment/ubuntu-production.md) §9.3.

---

## 15. Related documentation

| Document | Contents |
|----------|----------|
| [`../README.md`](../README.md) | How to run the backend locally and in Docker |
| [`api/01-auth.md`](api/01-auth.md) | Auth API contract |
| [`api/35-customer-portal-saas-frontend-guide.md`](api/35-customer-portal-saas-frontend-guide.md) | SaaS frontend handoff |
| [`api/36-multi-org-login.md`](api/36-multi-org-login.md) | Multi-org login flow |
| [`api/38-usage-quotas-support-billing.md`](api/38-usage-quotas-support-billing.md) | Usage, quotas, support, coupons |
| [`api/33-taskio-admin-portal.md`](api/33-taskio-admin-portal.md) | Platform operator API |
| [`deployment/ubuntu-production.md`](deployment/ubuntu-production.md) | Production deployment, NATS firewall checklist |
| [`compliance/data-deletion-matrix.md`](compliance/data-deletion-matrix.md) | GDPR delete saga per-service semantics |
| [`deployment/wildcard-dns-setup.md`](deployment/wildcard-dns-setup.md) | `*.taskio.digital` DNS |
| [`SYSTEM_OVERVIEW_AND_API_GUIDE.md`](SYSTEM_OVERVIEW_AND_API_GUIDE.md) | Frontend-oriented API index |

**Live API reference:** start gateway → http://localhost:3000/api/docs

---

## 16. Quick start (minimum SaaS stack)

```bash
cd rwptms

# Infrastructure
docker compose up -d postgres-auth postgres-users postgres-billing postgres-platform postgres-support postgres-compliance nats redis

# Migrations (first time)
pnpm migration:run:billing-svc
pnpm migration:run:platform-svc
pnpm migration:run:support-svc
pnpm migration:run:compliance-svc

# Applications (separate terminals)
pnpm run start:dev                    # gateway :3000
pnpm exec nest start auth-svc --watch
pnpm exec nest start user-svc --watch
pnpm run start:dev:billing-svc        # :3020 webhooks
pnpm run start:dev:platform-svc
pnpm run start:dev:support-svc
pnpm run start:dev:compliance-svc

# Stripe webhooks (test mode)
stripe listen --forward-to localhost:3020/webhooks/stripe
```

Verify: `curl http://localhost:3000/v1/billing/plans` and open http://localhost:3000/api/docs

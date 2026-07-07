# Taskio Admin Portal — Frontend Handoff & Feature Completion Guide

**Date:** July 2026  
**Project:** `rwptms/admin-portal`  
**Audience:** Frontend developers  
**API plane:** `/v1/platform/*` only (never customer `/v1/auth/login`)

This document lists **every backend capability** available to the admin portal, the **current frontend status**, and a **prioritized checklist** to reach 100%.

---

## 1. Executive summary

The Taskio Admin Portal is the **platform control plane** for Taskio staff (`platform_admin` / `platform_support`). It must use a **platform JWT** (`aud: "platform"`) from `POST /v1/platform/auth/login`.

| Area | Backend | Frontend target | Status |
|------|---------|-----------------|--------|
| Auth (login, refresh, logout) | ✅ Live | Full flow | ✅ Done (in full portal) |
| Dashboard — system stats | ✅ Live | Cards + quick links | 🟡 Partial |
| Dashboard — SaaS analytics (MRR) | ✅ Live | Revenue widgets | ❌ Not built |
| Tenants — list / detail / provision | ✅ Live | Full CRUD UI | ✅ Mostly done |
| Plans & features (plan builder) | ✅ Live | Editor + publish | 🟡 Partial |
| Subscriptions (platform-wide) | ✅ Live | Filterable table | 🟡 Partial |
| Feature overrides (per tenant) | ✅ Live | Tenant tab | 🟡 Partial (`limitValue` missing) |
| Coupons (promo codes) | ✅ Live | CRUD + plan picker | 🟡 Stub only |
| Support queue | ✅ Live | Queue + ticket detail | 🟡 Stub only |
| Audit log | ✅ Live | Filters + diff view | 🟡 Partial |
| Platform operators | ✅ Live | CRUD | ✅ Done |
| Agent versions | ✅ Live | Publish form | ❌ Not built |
| Report backfill | ✅ Live | Admin tool | ❌ Not built |

**Overall frontend completion: ~72%** (core tenant/plan flows exist; SaaS additions and polish remain).

**Backend readiness for admin portal: ~98%** — all platform routes are implemented. Run `support-svc` locally for support tickets.

> **Repo note:** The canonical full portal lives under `rwptms/admin-portal/` (routes, `platform.ts`, all pages). Some environments may only have stub pages for **Coupons** and **Support** — restore or merge from the complete branch before shipping.

---

## 2. Prerequisites (local dev)

```bash
cd rwptms

# Infra
docker compose up -d postgres-auth postgres-users postgres-billing postgres-platform postgres-support nats redis

# Migrations (first time)
pnpm migration:run:platform-svc
pnpm migration:run:billing-svc
pnpm migration:run:support-svc

# Services (separate terminals)
pnpm run start:dev                    # gateway :3000
pnpm run start:dev:platform-svc
pnpm run start:dev:billing-svc
pnpm run start:dev:support-svc

# Bootstrap operator (once)
pnpm platform:operator:create \
  --email admin@taskio.digital \
  --firstName Jane \
  --lastName Doe \
  --role platform_admin \
  --password 'YourSecurePassword12!'

# Admin portal
cd admin-portal && pnpm install && pnpm dev   # http://localhost:5174
```

| Variable | Purpose | Default |
|----------|---------|---------|
| `VITE_PLATFORM_API_URL` | API base (include `/v1/platform`) | `http://localhost:3000/v1/platform` |
| `VITE_API_PROXY` | Vite dev proxy for `/v1` | `http://localhost:3000` |

**Swagger (live contract):** http://localhost:3000/api/docs — use **Authorize → platform-access-token**.

**CORS:** gateway must allow `http://localhost:5174` and `https://admin.taskio.digital`.

---

## 3. Auth & roles (read this first)

### Login

```http
POST /v1/platform/auth/login
Content-Type: application/json

{ "email": "admin@taskio.digital", "password": "..." }
```

Response `data` (camelCase or snake_case — accept both):

```json
{
  "accessToken": "eyJ...",
  "refreshToken": "eyJ...",
  "operatorId": "uuid",
  "role": "platform_admin"
}
```

Store in `sessionStorage`: `platform_access_token`, `platform_refresh_token`.

On **401**, call `POST /v1/platform/auth/refresh` once, then retry.

### JWT payload

```typescript
interface PlatformJwt {
  sub: string;           // operatorId
  role: 'platform_admin' | 'platform_support';
  aud: 'platform';
  exp: number;
}
```

### Role matrix (backend enforcement)

| Feature | `platform_admin` | `platform_support` |
|---------|------------------|---------------------|
| Login, refresh, logout | ✅ | ✅ |
| `GET /stats` | ✅ | ✅ |
| `GET /analytics` | ✅ | ✅ |
| `GET /tenants`, `GET /tenants/:id` | ✅ | ✅ |
| `POST /tenants` (provision) | ✅ | ❌ 403 |
| `PATCH /tenants/:id/status` | ✅ | ❌ 403 |
| `PATCH /tenants/:id/subscription` | ✅ | ❌ 403 |
| `PATCH /tenants/:id/tenant` | ✅ | ❌ 403 |
| Plans, features, subscriptions, overrides | ✅ | ❌ 403 (entire plan-builder controller) |
| `GET/POST/PATCH /coupons` | ✅ | ❌ 403 |
| Support queue (`/support/tickets/*`) | ✅ | ✅ |
| `GET /audit-events` | ✅ | ✅ |
| Operators CRUD | ✅ | ❌ 403 (list is admin-only) |
| Agent versions, report backfill | ✅ | ❌ 403 |

**Frontend must hide or disable write actions** for `platform_support` on admin-only routes. Today the sidebar shows Plans/Features to support users → they get 403.

---

## 4. Response envelope

All APIs return:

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
  "error": { "code": "FORBIDDEN", "message": "...", "requestId": "..." }
}
```

**Paginated lists** — backend returns inside `data`:

```typescript
{ items: T[]; total: number; page: number; limit: number }
```

Subscriptions list may also use `{ data: T[] }` — keep fallback parsing.

---

## 5. Complete feature catalog (backend → UI)

### 5.1 Authentication

| Route | Page | API | Frontend work |
|-------|------|-----|---------------|
| `/login` | Login | `POST /auth/login`, `/auth/refresh`, `/auth/logout` | ✅ Done |

---

### 5.2 Dashboard

| Route | Page | API | Displays | Frontend work |
|-------|------|-----|----------|---------------|
| `/` | Dashboard | `GET /stats` | `totalOrgs`, `totalUsers`, `activeSessionsNow`, `uptime` | 🟡 Show all fields |
| `/` | Dashboard | `GET /analytics` | `mrr`, `totalSubscriptions`, `byStatus`, `activeTenants`, `orgCount`, `userCount` | ❌ **Build SaaS widgets** |

**`GET /analytics` response example:**

```json
{
  "totalSubscriptions": 128,
  "byStatus": { "active": 95, "trialing": 12, "past_due": 3, "canceled": 18 },
  "mrr": 12450.0,
  "activeTenants": 107,
  "orgCount": 42,
  "userCount": 890
}
```

**Tasks:**
- [ ] Call `getAnalytics()` from `src/api/billing-admin.ts` (or merge into `platform.ts`)
- [ ] MRR card, subscription status chart, tenant count
- [ ] Quick links to Tenants, Subscriptions, Support, Coupons

---

### 5.3 Tenants

| Route | Page | API | Frontend work |
|-------|------|-----|---------------|
| `/tenants` | List | `GET /tenants?page&limit&search&isActive` | ✅ Done |
| `/tenants` | Activate/deactivate | `PATCH /tenants/:orgId/status` `{ isActive }` | ✅ Done — guard `platform_admin` |
| `/tenants/provision` | Wizard | `POST /tenants`, `GET /plans` | 🟡 Show `linkedExistingAccount`, `inviteToken` on success |
| `/tenants/:orgId` | Overview | `GET /tenants/:orgId` | ✅ Done |
| `/tenants/:orgId` | Subscription tab | `PATCH /tenants/:orgId/subscription` | ✅ Done |
| `/tenants/:orgId` | Entitlements tab | (read from `GET /tenants/:orgId`) | ✅ Read-only |
| `/tenants/:orgId` | Overrides tab | `GET/POST/DELETE .../feature-overrides` | 🟡 Add `limitValue` field |
| `/tenants/:orgId` | Enterprise tab | `PATCH /tenants/:orgId/tenant` | 🟡 Confirm `tenantTier` enum with backend |

**Provision body:**

```json
{
  "orgName": "Acme Inc",
  "adminEmail": "admin@acme.com",
  "adminFirstName": "Jane",
  "adminLastName": "Doe",
  "timezone": "UTC",
  "planSlug": "team",
  "seats": 10,
  "billingInterval": "monthly",
  "sendInviteEmail": true
}
```

See [docs/api/37-platform-tenant-provision-workflow.md](docs/api/37-platform-tenant-provision-workflow.md).

---

### 5.4 Plan builder (admin only)

| Route | Page | API | Frontend work |
|-------|------|-----|---------------|
| `/plans` | List | `GET /plans`, `POST /plans/:id/publish` | 🟡 Use `stripeProductId` for Stripe column |
| `/plans/new`, `/plans/:id` | Editor | `POST/PATCH /plans`, `PUT .../features`, `PUT .../pricing`, `POST .../offers` | 🟡 Send `limitValue` per feature; offer edit UI |
| `/features` | Catalog | `GET /features`, `POST /features` | 🟡 No update/delete UI yet |
| `/subscriptions` | All subs | `GET /subscriptions?page&limit` | 🟡 Server-side status filter |

**Plan feature row (PUT `/plans/:planId/features`):**

```json
{
  "features": [
    { "featureKey": "collab.meetings", "enabled": true, "limitValue": 50 }
  ]
}
```

**Offer update:** `PATCH /offers/:offerId` — add deactivate/edit UI (client exists, page missing).

---

### 5.5 Coupons (NEW — SaaS)

| Route | Page | API | Role | Frontend work |
|-------|------|-----|------|---------------|
| `/coupons` | List + create | `GET /coupons?page&planId` | admin | 🟡 **Replace stub** — plan dropdown from `GET /plans` |
| `/coupons` | Create | `POST /coupons` | admin | 🟡 Full form (see below) |
| `/coupons/:id` | Edit | `PATCH /coupons/:id` | admin | ❌ Deactivate, extend `validUntil`, `maxRedemptions` |

**Create coupon body:**

```json
{
  "couponCode": "LAUNCH20",
  "name": "Launch 20% off",
  "discountPercent": "20.00",
  "durationMonths": 3,
  "validFrom": "2026-01-01T00:00:00.000Z",
  "validUntil": "2026-12-31T23:59:59.000Z",
  "maxRedemptions": 100,
  "planId": "uuid-of-plan",
  "isPublic": true
}
```

**Tasks:**
- [ ] Add `/coupons` to `routes.tsx` and Sidebar (admin only)
- [ ] Extend `src/api/billing-admin.ts`: `updateCoupon(id, body)`
- [ ] Types: `Coupon`, `CreateCouponRequest` in `src/types/index.ts`
- [ ] Table columns: code, plan name, discount, redemptions, valid until, active

Customers validate codes via `POST /v1/billing/offers/validate` (workspace API — not admin portal).

---

### 5.6 Support queue (NEW — SaaS)

| Route | Page | API | Role | Frontend work |
|-------|------|-----|------|---------------|
| `/support` | Queue | `GET /support/tickets?status&page` | admin + support | 🟡 **Replace stub** |
| `/support/:ticketId` | Detail | `GET /support/tickets/:id` | admin + support | ❌ Build thread UI |
| `/support/:ticketId` | Reply | `POST /support/tickets/:id/messages` | admin + support | ❌ |
| `/support/:ticketId` | Status | `PATCH /support/tickets/:id/status` | admin + support | ❌ |
| `/support/:ticketId` | Assign | `PATCH /support/tickets/:id/assign` | admin + support | ❌ Operator picker |

**Reply body:**

```json
{
  "body": "We have fixed checkout — please retry.",
  "operatorId": "<current operator sub from JWT>"
}
```

**Ticket statuses:** `open` → `in_progress` → `waiting_customer` → `resolved` → `closed`

**Tasks:**
- [ ] Add routes + Sidebar link (all authenticated operators)
- [ ] API client functions in `platform.ts` or `billing-admin.ts`:
  - `listSupportTickets(status?, page?)`
  - `getSupportTicket(id)`
  - `replyToTicket(id, { body, operatorId })`
  - `updateTicketStatus(id, { status })`
  - `assignTicket(id, { operatorId })`
- [ ] Link `orgId` to `/tenants/:orgId`
- [ ] Filter tabs: Open / In progress / Waiting / Resolved

Requires **`support-svc`** running locally.

---

### 5.7 Audit log

| Route | Page | API | Frontend work |
|-------|------|-----|---------------|
| `/audit` | List | `GET /audit-events?page&limit&action&targetOrgId&operatorId&startDate&endDate` | 🟡 Wire missing filters |

**Tasks:**
- [ ] Filters: `operatorId`, `startDate`, `endDate`
- [ ] Display `oldValues`, `newValues`, `resourceType` in expandable row

---

### 5.8 Platform operators

| Route | Page | API | Frontend work |
|-------|------|-----|---------------|
| `/operators` | List / create / suspend | `GET/POST /operators`, `PATCH /operators/:id/status` | ✅ Done |

---

### 5.9 Operations tools (admin only)

| Route | Page | API | Frontend work |
|-------|------|-----|---------------|
| `/operations/agent` | Publish agent | `POST /agent-versions` | ❌ New page |
| `/operations/reports` | Backfill | `POST /reports/backfill-daily` | ❌ New page |

**Agent version body** (see Swagger `PublishAgentVersionDto`):

```json
{
  "version": "2.4.0",
  "downloadUrl": "https://...",
  "releaseNotes": "...",
  "platform": "windows"
}
```

**Backfill body** (see Swagger `BackfillDailyReportsDto`):

```json
{
  "orgId": "optional-uuid",
  "startDate": "2026-01-01",
  "endDate": "2026-01-31"
}
```

---

## 6. Complete API reference

Base: `{VITE_PLATFORM_API_URL}` → `http://localhost:3000/v1/platform`

| # | Method | Path | Role | UI status |
|---|--------|------|------|-----------|
| 1 | POST | `/auth/login` | — | ✅ |
| 2 | POST | `/auth/refresh` | — | ✅ |
| 3 | POST | `/auth/logout` | both | ✅ |
| 4 | GET | `/stats` | both | 🟡 |
| 5 | GET | `/analytics` | both | ❌ |
| 6 | GET | `/tenants` | both | ✅ |
| 7 | GET | `/tenants/:orgId` | both | ✅ |
| 8 | POST | `/tenants` | admin | 🟡 |
| 9 | PATCH | `/tenants/:orgId/status` | admin | ✅ |
| 10 | PATCH | `/tenants/:orgId/subscription` | admin | ✅ |
| 11 | PATCH | `/tenants/:orgId/tenant` | admin | 🟡 |
| 12 | GET | `/features` | admin | ✅ |
| 13 | POST | `/features` | admin | 🟡 |
| 14 | GET | `/plans` | admin | ✅ |
| 15 | POST | `/plans` | admin | ✅ |
| 16 | PATCH | `/plans/:planId` | admin | ✅ |
| 17 | PUT | `/plans/:planId/features` | admin | 🟡 |
| 18 | PUT | `/plans/:planId/pricing` | admin | ✅ |
| 19 | POST | `/plans/:planId/publish` | admin | ✅ |
| 20 | POST | `/plans/:planId/offers` | admin | ✅ |
| 21 | PATCH | `/offers/:offerId` | admin | ❌ UI |
| 22 | GET | `/subscriptions` | admin | 🟡 |
| 23 | GET | `/tenants/:orgId/feature-overrides` | admin | ✅ |
| 24 | POST | `/tenants/:orgId/feature-overrides` | admin | 🟡 |
| 25 | DELETE | `/tenants/:orgId/feature-overrides/:featureKey` | admin | ✅ |
| 26 | GET | `/coupons` | admin | 🟡 stub |
| 27 | POST | `/coupons` | admin | 🟡 stub |
| 28 | PATCH | `/coupons/:id` | admin | ❌ |
| 29 | GET | `/support/tickets` | both | 🟡 stub |
| 30 | GET | `/support/tickets/:id` | both | ❌ |
| 31 | POST | `/support/tickets/:id/messages` | both | ❌ |
| 32 | PATCH | `/support/tickets/:id/status` | both | ❌ |
| 33 | PATCH | `/support/tickets/:id/assign` | both | ❌ |
| 34 | GET | `/audit-events` | both | 🟡 |
| 35 | GET | `/operators` | admin | ✅ |
| 36 | POST | `/operators` | admin | ✅ |
| 37 | PATCH | `/operators/:operatorId/status` | admin | ✅ |
| 38 | POST | `/agent-versions` | admin | ❌ |
| 39 | POST | `/reports/backfill-daily` | admin | ❌ |

---

## 7. Target routes & navigation

| Route | Page | Nav visible | Min role |
|-------|------|-------------|----------|
| `/login` | Login | — | — |
| `/` | Dashboard | ✅ | support |
| `/tenants` | Tenants | ✅ | support |
| `/tenants/provision` | Provision | ✅ | admin |
| `/tenants/:orgId` | Tenant detail | — | support |
| `/plans` | Plans | ✅ | admin |
| `/plans/new` | Create plan | — | admin |
| `/plans/:planId` | Edit plan | — | admin |
| `/features` | Features | ✅ | admin |
| `/subscriptions` | Subscriptions | ✅ | admin |
| `/coupons` | Coupons | ✅ | admin |
| `/support` | Support queue | ✅ | support |
| `/support/:ticketId` | Ticket detail | — | support |
| `/audit` | Audit log | ✅ | support |
| `/operators` | Operators | ✅ | admin |
| `/operations/agent` | Agent versions | ✅ | admin |
| `/operations/reports` | Report backfill | ✅ | admin |

Implement `usePlatformRole()` hook:

```typescript
const isAdmin = role === 'platform_admin';
// Hide: Plans, Features, Subscriptions, Coupons, Operators, Operations
// when !isAdmin
```

---

## 8. TypeScript types to add (`src/types/index.ts`)

```typescript
// ─── Analytics (dashboard) ───
export interface PlatformAnalytics {
  totalSubscriptions: number;
  byStatus: Record<string, number>;
  mrr: number;
  activeTenants: number;
  orgCount?: number;
  userCount?: number;
}

// ─── Coupons ───
export interface Coupon {
  id: string;
  couponCode: string;
  name: string;
  discountPercent?: string;
  durationMonths?: number;
  validFrom?: string;
  validUntil?: string;
  maxRedemptions?: number;
  redemptionCount?: number;
  planId: string;
  isActive: boolean;
  isPublic?: boolean;
}

export interface CreateCouponRequest {
  couponCode: string;
  name: string;
  discountPercent?: string;
  durationMonths?: number;
  validFrom?: string;
  validUntil?: string;
  maxRedemptions?: number;
  planId: string;
  isPublic?: boolean;
}

// ─── Support ───
export type TicketStatus =
  | 'open'
  | 'in_progress'
  | 'waiting_customer'
  | 'resolved'
  | 'closed';

export interface SupportTicket {
  id: string;
  orgId: string;
  submitterUserId: string;
  assignedOperatorId: string | null;
  subject: string;
  category: string;
  priority: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  messages?: SupportTicketMessage[];
}

export interface SupportTicketMessage {
  id: string;
  authorType: 'customer' | 'operator';
  authorId: string;
  body: string;
  createdAt: string;
}
```

Existing types (`Tenant`, `Plan`, `Feature`, `OrgSubscription`, `AuditEvent`, `PlatformOperator`, etc.) remain as documented in the prior portal codebase.

---

## 9. API client structure (recommended)

Merge stubs into one module:

```
src/api/
├── client.ts          # fetch wrapper, Bearer token, 401 refresh
├── platform.ts        # all /v1/platform/* (existing 27 functions)
└── platform-saas.ts   # analytics, coupons, support (or extend platform.ts)
```

**Functions to add:**

| Function | Method | Path |
|----------|--------|------|
| `getAnalytics()` | GET | `/analytics` |
| `listCoupons(page?, planId?)` | GET | `/coupons` |
| `createCoupon(body)` | POST | `/coupons` |
| `updateCoupon(id, body)` | PATCH | `/coupons/:id` |
| `listSupportTickets(status?, page?)` | GET | `/support/tickets` |
| `getSupportTicket(id)` | GET | `/support/tickets/:id` |
| `replyToTicket(id, body)` | POST | `/support/tickets/:id/messages` |
| `updateTicketStatus(id, status)` | PATCH | `/support/tickets/:id/status` |
| `assignTicket(id, operatorId)` | PATCH | `/support/tickets/:id/assign` |
| `publishAgentVersion(body)` | POST | `/agent-versions` |
| `backfillDailyReports(body)` | POST | `/reports/backfill-daily` |

---

## 10. Prioritized implementation checklist

### P0 — Ship SaaS operator workflows (1–2 sprints)

1. [ ] Role-based sidebar (`platform_support` vs `platform_admin`)
2. [ ] Dashboard analytics widgets (`GET /analytics`)
3. [ ] Coupons page — full CRUD with plan selector
4. [ ] Support queue list + ticket detail + reply + status
5. [ ] Wire `/coupons` and `/support` in `routes.tsx` + Sidebar

### P1 — Complete existing partial pages

6. [ ] Feature override `limitValue` on tenant detail
7. [ ] Plan editor — `limitValue` per feature checkbox
8. [ ] Offer edit UI (`PATCH /offers/:offerId`)
9. [ ] Audit log — date range + operator filters + JSON diff
10. [ ] Provision success — show `linkedExistingAccount` + invite link
11. [ ] Subscriptions — server-side pagination/filter

### P2 — Operations & polish

12. [ ] Agent version publish page
13. [ ] Report backfill page
14. [ ] Plans list — `stripeProductId` column
15. [ ] Feature catalog — update/deactivate (if backend adds PATCH)
16. [ ] Error toasts for 403 with clear “admin only” message
17. [ ] Loading / empty states on all tables

### P3 — Quality

18. [ ] E2E: login → list tenants → open support ticket
19. [ ] Typecheck strict — remove `unknown[]` from coupon/support stubs
20. [ ] Production env: `VITE_PLATFORM_API_URL=https://api.taskio.digital/v1/platform`

---

## 11. What is NOT in the admin portal

These are **customer workspace** APIs — do not call from admin portal:

| API | Used by |
|-----|---------|
| `POST /v1/auth/login` | Customer portal |
| `GET /v1/billing/plans` (public) | Marketing / customer pricing |
| `POST /v1/billing/checkout` | Customer org admin |
| `GET /v1/support/tickets` (org-scoped) | Customer portal support tab |

Platform support uses **`/v1/platform/support/tickets`** (cross-tenant queue).

---

## 12. Related documentation

| Document | Purpose |
|----------|---------|
| [docs/api/33-taskio-admin-portal.md](docs/api/33-taskio-admin-portal.md) | API cheat sheet |
| [docs/api/34-admin-portal-frontend-plan.md](docs/api/34-admin-portal-frontend-plan.md) | Original implementation plan |
| [docs/api/37-platform-tenant-provision-workflow.md](docs/api/37-platform-tenant-provision-workflow.md) | Provision + multi-org |
| [docs/api/38-usage-quotas-support-billing.md](docs/api/38-usage-quotas-support-billing.md) | Quotas + customer support (context) |
| [docs/BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md) | Full backend architecture |
| Swagger `/api/docs` | Live OpenAPI — **source of truth** |

---

## 13. Definition of done (100%)

The admin portal is **complete** when:

- [ ] Every row in **§6 API reference** has a corresponding UI (or explicit “admin-only CLI” note)
- [ ] `platform_support` users see only allowed nav items (no 403 surprises)
- [ ] Dashboard shows both `/stats` and `/analytics`
- [ ] Coupons and support are production-quality (not stubs)
- [ ] All types in §8 are implemented (no `unknown` / `Record<string, unknown>` in pages)
- [ ] README in `admin-portal/` matches routes and env vars
- [ ] Tested against local stack: gateway + platform-svc + billing-svc + support-svc

---

*Backend handoff — July 2026. Questions: check Swagger first, then gateway controllers under `apps/gateway/src/controllers/platform/`.*

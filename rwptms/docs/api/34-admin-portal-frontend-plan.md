# Taskio Admin Portal — Frontend Implementation Plan

Complete guide for building the **Taskio Platform Control Plane** — the internal admin portal used exclusively by Taskio staff (`platform_admin` / `platform_support`).

Companion docs:

| Doc | Audience |
|-----|----------|
| [33-taskio-admin-portal.md](./33-taskio-admin-portal.md) | Quick API cheat sheet |
| [32-billing-frontend-integration.md](./32-billing-frontend-integration.md) | Customer workspace billing UI |
| Swagger `/api/docs` | Live API contract |

**Scaffold:** `rwptms/admin-portal/` (React + Vite + TypeScript)

> **Identity model note:** Platform operators (Taskio staff) are completely separate from customer workspace users. They have their own database table (`platform_operators`), their own JWT audience (`aud: "platform"`), and their own login endpoint. They never appear in customer `users` or `organizations`.

---

## 1. Architecture overview

```mermaid
flowchart TB
  subgraph customer [Customer plane]
    WorkspaceSPA["Workspace SPA\n*.taskio.digital"]
    CAuth["POST /v1/auth/login"]
    WorkspaceSPA --> CAuth
  end

  subgraph platform [Platform plane]
    AdminPortal["Admin Portal\nadmin.taskio.digital"]
    PAuth["POST /v1/platform/auth/login"]
    AdminPortal --> PAuth
  end

  Gateway["API Gateway"]
  WorkspaceSPA --> Gateway
  AdminPortal --> Gateway
  Gateway -->|"aud=workspace JWT"| CustomerServices["auth-svc / user-svc / ..."]
  Gateway -->|"aud=platform JWT"| PlatformSvc["platform-svc"]
```

Key separation properties:

- Platform operators authenticate at `/v1/platform/auth/login` — never `/v1/auth/login`
- Platform JWTs carry `aud: "platform"` — the gateway rejects them on all customer routes
- Customer workspace JWTs (`aud: "workspace"`) are rejected on all `/v1/platform/*` routes
- Platform operators have no `orgId` claim — they are not tenant users

---

## 2. Project structure

```
rwptms/admin-portal/
├── index.html
├── package.json            # React 18, Vite, TypeScript, React Router
├── tsconfig.json
├── vite.config.ts          # Proxy /v1/platform/* → localhost:3000
├── .env.example            # VITE_PLATFORM_API_URL
└── src/
    ├── main.tsx
    ├── routes.tsx           # React Router, <AuthGuard>
    ├── vite-env.d.ts
    ├── styles/
    │   └── global.css
    ├── api/
    │   ├── client.ts        # Base fetch wrapper (auth headers, error handling)
    │   └── platform.ts      # All /v1/platform/* API calls
    ├── types/
    │   └── index.ts         # TypeScript interfaces mirroring backend DTOs
    ├── hooks/
    │   └── useAuth.tsx      # Login state, token storage, auto-refresh
    ├── layouts/
    │   └── AdminLayout.tsx  # Sidebar + header shell
    ├── components/
    │   ├── PageHeader.tsx
    │   ├── Sidebar.tsx
    │   ├── StatusBadge.tsx
    │   └── ui.tsx           # Generic card, button, input, table primitives
    └── pages/
        ├── LoginPage.tsx
        ├── DashboardPage.tsx
        ├── tenants/
        │   ├── TenantsListPage.tsx
        │   ├── TenantDetailPage.tsx
        │   └── ProvisionTenantPage.tsx
        ├── plans/
        │   ├── PlansListPage.tsx
        │   └── PlanEditorPage.tsx
        ├── subscriptions/
        │   └── SubscriptionsListPage.tsx
        ├── features/
        │   └── FeaturesListPage.tsx
        └── audit/
            └── AuditPage.tsx
```

---

## 3. Environment configuration

```
# .env (local dev)
VITE_PLATFORM_API_URL=http://localhost:3000/v1/platform
```

```
# Production
VITE_PLATFORM_API_URL=https://api.taskio.digital/v1/platform
```

The Vite dev server is proxied in `vite.config.ts` so you don't need CORS configuration during local development.

---

## 4. Authentication flow

### Login

```
POST /v1/platform/auth/login
Body: { email, password }
Response: { accessToken, refreshToken, operator: { id, email, role, firstName, lastName } }
```

The access token is a JWT with `aud: "platform"`. Store it in `localStorage` under the key `platform_access_token`. The `useAuth` hook manages this automatically.

### Token refresh

```
POST /v1/platform/auth/refresh
Body: { refreshToken }
Response: { accessToken, refreshToken }
```

The API client in `src/api/client.ts` intercepts 401 responses and automatically attempts a token refresh. On success the retry is transparent to the caller. On failure the user is redirected to `/login`.

### Logout

```
POST /v1/platform/auth/logout
Body: { refreshToken }
```

Clears both tokens from storage and redirects to `/login`.

### `useAuth` hook

```typescript
const { operator, login, logout, isLoading } = useAuth();
```

`operator` is `null` when unauthenticated. All protected pages are wrapped in an `<AuthGuard>` component defined in `src/routes.tsx` that redirects to `/login` if `operator` is null.

---

## 5. API reference

All calls go through `src/api/platform.ts` which wraps `src/api/client.ts`.

### Authentication

| Function | Method | Path |
|----------|--------|------|
| `loginOperator(email, password)` | POST | `/auth/login` |
| `refreshTokens(refreshToken)` | POST | `/auth/refresh` |
| `logoutOperator(refreshToken)` | POST | `/auth/logout` |

### Tenants

| Function | Method | Path |
|----------|--------|------|
| `listTenants(page?, limit?, search?)` | GET | `/tenants` |
| `getTenant(orgId)` | GET | `/tenants/:id` |
| `provisionTenant(dto)` | POST | `/tenants` |
| `updateTenantStatus(orgId, dto)` | PATCH | `/tenants/:id/status` |
| `updateTenantSubscription(orgId, dto)` | PATCH | `/tenants/:id/subscription` |

### Plans & billing

| Function | Method | Path |
|----------|--------|------|
| `listPlans()` | GET | `/plans` |
| `createPlan(dto)` | POST | `/plans` |
| `updatePlan(id, dto)` | PATCH | `/plans/:id` |
| `deletePlan(id)` | DELETE | `/plans/:id` |
| `listFeatures()` | GET | `/features` |
| `upsertFeature(dto)` | POST | `/features` |
| `listSubscriptions(page?, orgId?)` | GET | `/subscriptions` |

### Platform admin

| Function | Method | Path |
|----------|--------|------|
| `getSystemStats()` | GET | `/stats` |
| `listAuditEvents(filters?)` | GET | `/audit-events` |
| `listOperators()` | GET | `/operators` |
| `createOperator(dto)` | POST | `/operators` |
| `updateOperator(id, dto)` | PATCH | `/operators/:id` |

---

## 6. Pages

### Login (`/login`)

A centered card with email + password fields. On submit calls `loginOperator`, stores the tokens, and redirects to `/`. Error messages are displayed inline. No "forgot password" link (platform operators reset credentials via the `create-platform-operator` CLI script).

### Dashboard (`/`)

Displays system-level stats from `getSystemStats()`:

- Total tenants (active / suspended / trial)
- Total users across all tenants
- Monthly recurring revenue (MRR)
- Recent platform audit events (last 5, linkable to `/audit`)

### Tenant List (`/tenants`)

Table of organizations with columns: Name, Slug, Plan, Status, Seats, Created. Supports search by name/slug. Each row links to the detail page. A "Provision new tenant" button links to `/tenants/provision`.

### Tenant Detail (`/tenants/:id`)

Shows full org detail including:

- Organization info (name, slug, timezone, workspace URL)
- Current subscription plan and seat count
- Status badge (active / suspended / trial) with an inline "Update status" action
- Feature entitlement overrides
- Last 10 audit events for this tenant

### Provision Tenant (`/tenants/provision`)

A multi-field form (not a wizard, for simplicity). Fields:

| Field | Required | Notes |
|-------|----------|-------|
| Organization name | Yes | Free text |
| Admin email | Yes | Will receive an invite email |
| Admin first name | Yes | |
| Admin last name | Yes | |
| Timezone | No | Defaults to `UTC` |
| Plan slug | No | Defaults to `free` |
| Seats | No | Defaults to 1 |
| Billing interval | No | `monthly` or `yearly` |
| Send invite email | No | Checkbox, defaults to true |

On submit calls `provisionTenant`. On success shows the new org's workspace URL and redirects to the tenant detail page.

### Plans List (`/plans`)

Editable list of billing plans. Each row shows name, slug, pricing tiers, and feature count. Inline "edit" button opens `PlanEditorPage`.

### Plan Editor (`/plans/:id` and `/plans/new`)

Form to edit plan name, description, features (multi-select from `listFeatures()`), pricing tiers (monthly/yearly, per-seat or flat), and offers.

### Features List (`/features`)

Table of feature keys with descriptions. Supports creating new feature keys via an inline form row.

### Subscriptions (`/subscriptions`)

Paginated table of all active subscriptions across tenants. Filterable by org. Columns: Tenant, Plan, Seats, Billing interval, Status, MRR, Created.

### Audit Log (`/audit`)

Paginated, filterable table of `platform_audit_events`. Filter controls:

- Target org (dropdown or text search)
- Action type (free text)
- Date range (from / to)
- Operator (who performed the action)

Columns: Timestamp, Operator, Action, Target Org, Resource, IP Address. Clicking a row expands to show `old_values` / `new_values` JSON diff.

---

## 7. Role-based UI

The `useAuth` hook exposes `operator.role` which is either `platform_admin` or `platform_support`. Apply visibility rules:

| Feature | `platform_admin` | `platform_support` |
|---------|------------------|--------------------|
| Provision new tenant | Yes | No |
| Update tenant status | Yes | No |
| Create/edit plans | Yes | No |
| Create/edit operators | Yes | No |
| View tenants | Yes | Yes |
| View audit log | Yes | Yes |
| View dashboard stats | Yes | Yes |
| View subscriptions | Yes | Yes |

Disable or hide action buttons based on `operator.role`. The API will enforce the same rules server-side regardless.

---

## 8. Local development

```bash
# Install dependencies
cd rwptms/admin-portal
npm install

# Start dev server (proxied to local gateway on :3000)
npm run dev
# → http://localhost:5175

# Build for production
npm run build
```

The gateway must be running locally. If you have not created a platform operator yet:

```bash
cd rwptms
pnpm platform:operator:create
# → Prompts for email, first/last name, password
```

---

## 9. Production deployment

The admin portal is a static SPA. Build it and serve from any CDN or static host:

```bash
npm run build
# → dist/  (serve this directory)
```

Recommended: deploy behind `admin.taskio.digital` with the environment variable:

```
VITE_PLATFORM_API_URL=https://api.taskio.digital/v1/platform
```

The API gateway already has `admin.taskio.digital` in its `CORS_ORIGINS`. No additional CORS configuration is needed.

**Access control note:** The admin portal has no IP allowlist at the application layer. For extra hardening, place it behind a VPN or IP-restricted CDN rule (Cloudflare Access, AWS WAF, etc.).

---

## 10. Deprecated routes

The following routes are still served by the gateway with a `Deprecation: true` response header for backward compatibility during the transition period. They will be removed in the next major release. All admin-portal code must use the `/v1/platform/*` equivalents.

| Deprecated | Replacement |
|------------|-------------|
| `GET /v1/super-admin/stats` | `GET /v1/platform/stats` |
| `GET /v1/super-admin/orgs` | `GET /v1/platform/tenants` |
| `GET /v1/super-admin/orgs/:id` | `GET /v1/platform/tenants/:id` |
| `PATCH /v1/super-admin/orgs/:id/status` | `PATCH /v1/platform/tenants/:id/status` |
| `PATCH /v1/super-admin/orgs/:id/subscription` | `PATCH /v1/platform/tenants/:id/subscription` |
| `GET /v1/super-admin/plan-builder/*` | `GET /v1/platform/plans/*` |

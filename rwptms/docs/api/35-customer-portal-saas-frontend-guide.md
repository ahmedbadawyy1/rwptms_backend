# Customer Workspace Portal — SaaS Frontend Guide

Guide for **frontend developers** updating the **customer workspace SPA** (`*.taskio.digital`) after the SaaS conversion and platform identity split.

This portal is for **paying customer organizations** — employees, managers, and org admins. It is **not** the Taskio internal admin portal.

| Portal | URL | API base | Users |
|--------|-----|----------|-------|
| **Customer workspace** (this doc) | `https://{slug}.taskio.digital` | `/v1/*` | `employee`, `manager`, `org_admin` |
| **Taskio admin** (separate app) | `https://admin.taskio.digital` | `/v1/platform/*` | `platform_admin`, `platform_support` |

Companion docs:

| Doc | Purpose |
|-----|---------|
| [SYSTEM_OVERVIEW_AND_API_GUIDE.md](../SYSTEM_OVERVIEW_AND_API_GUIDE.md) | Portal architecture & API index |
| [32-billing-frontend-integration.md](./32-billing-frontend-integration.md) | Billing API detail |
| [33-taskio-admin-portal.md](./33-taskio-admin-portal.md) | Taskio staff admin portal (do **not** mix into workspace SPA) |
| [34-admin-portal-frontend-plan.md](./34-admin-portal-frontend-plan.md) | Admin portal implementation plan |
| [36-multi-org-login.md](./36-multi-org-login.md) | Jira-style multi-org login, org picker, switch-org |

---

## 1. What changed (backend → frontend impact)

### Identity split

```mermaid
flowchart LR
  subgraph customer [Customer workspace SPA]
    Login["POST /v1/auth/login"]
    JWT["JWT aud=workspace\norg + entitlements"]
  end

  subgraph platform [Taskio admin portal — separate repo/app]
    PLogin["POST /v1/platform/auth/login"]
    PJWT["JWT aud=platform\nno orgId"]
  end

  Gateway["API Gateway"]
  customer --> Gateway
  platform --> Gateway
```

| Before | After (customer portal) |
|--------|-------------------------|
| `super_admin` role in workspace JWT | **Removed** — no customer user is Taskio staff |
| `/superadmin` route in workspace SPA | **Remove** — use separate admin portal |
| `/v1/super-admin/*` from workspace | **Remove** — deprecated; platform uses `/v1/platform/*` |
| No billing / entitlements | **Add** pricing, checkout, subscription UI |
| Flat feature access | **Gate** by plan + `entitlements[]` in JWT |
| Single app URL | **Per-tenant** subdomain `{slug}.taskio.digital` |

### Customer roles (only these three)

| Role | Hierarchy | Portal area |
|------|-----------|-------------|
| `org_admin` | 3 (highest) | `/admin/*` + billing settings |
| `manager` | 2 | `/admin/*` (no billing admin) |
| `employee` | 1 | `/employee/*` |

There is **no** `super_admin` on the customer plane. Route guards must not check for it.

---

## 2. Environment variables

Add or confirm in the workspace SPA build:

| Variable | Example | Notes |
|----------|---------|-------|
| `VITE_API_BASE_URL` | `https://api.taskio.digital/v1` | Must include `/v1` |
| `VITE_RWPTMS_WS_URL` | `wss://ws.taskio.digital` | Socket.IO |
| `VITE_PUBLIC_APP_URL` | `https://portal.taskio.digital` | Marketing / pricing site (optional) |

**Do not** set `VITE_PLATFORM_API_URL` in the customer portal — that is for the Taskio admin app only.

---

## 3. Authentication (workspace plane)

> **Multi-org:** One email can belong to multiple tenants. Central login lives at `login.taskio.digital`; see [36-multi-org-login.md](./36-multi-org-login.md).

### Login

```http
POST /v1/auth/login
{ "email": "user@acme.com", "password": "..." }
```

**Outcomes:**

| Case | Action |
|------|--------|
| Single org | Store tokens; redirect to `workspaceUrl` |
| Multiple orgs | Show picker; `POST /v1/auth/login/select-org` with `login_session` |
| On `{slug}.taskio.digital` | Subdomain auto-selects org — no picker if user is a member |

Response includes `access_token`, `refresh_token`, and on success `workspaceUrl`, `orgId`, `slug`, `role`.

### Workspace JWT

The access token is a **workspace JWT**:
  sub: string;                    // userId
  aud: 'workspace';               // reject if missing or 'platform'
  org: string;                    // orgId
  role: 'org_admin' | 'manager' | 'employee';
  orgPlan: string;                // e.g. "free" | "team" | "business"
  subscriptionStatus: string;     // "trialing" | "active" | "past_due" | ...
  entitlements: string[];         // e.g. ["core.pm", "monitor.agent", ...]
  jti: string;
  iat: number;
  exp: number;
}
```

Decode on the client (e.g. `jwt-decode`) to drive UI without extra API calls.

### Org switcher

```http
GET /v1/auth/memberships
POST /v1/auth/switch-org
{ "orgId": "...", "refresh_token": "..." }
```

After switch, redirect to the new `workspaceUrl`. Details in [36-multi-org-login.md](./36-multi-org-login.md).

### Refresh

```http
POST /v1/auth/refresh
{ "refresh_token": "..." }
```

After plan upgrade/downgrade, **force refresh** so `entitlements` and `subscriptionStatus` update in the token. See [32-billing §12](./32-billing-frontend-integration.md).

### Registration (self-serve trial)

Still available for public signup:

```http
POST /v1/auth/register
{
  "orgName": "Acme Inc",
  "email": "admin@acme.com",
  "password": "...",
  "firstName": "Jane",
  "lastName": "Doe",
  "timezone": "UTC"
}
```

Response includes `workspaceUrl` (e.g. `https://acme.taskio.digital`). **Redirect** the browser there after signup.

> Enterprise tenants may be provisioned by Taskio staff via the admin portal (`POST /v1/platform/tenants`) instead of public register. The workspace SPA does not call that endpoint.

### Invite accept

Unchanged: `POST /v1/auth/invite/accept` with invite token.

---

## 4. Remove from customer portal

Delete or refactor these patterns:

| Item | Action |
|------|--------|
| Route `/superadmin` | Remove entirely |
| `src/api/superAdmin.ts` | Remove or move to admin-portal repo |
| `RoleGuard` checks for `super_admin` | Remove |
| Navigation link "Super Admin" | Remove |
| Calls to `/v1/super-admin/*` | Remove (deprecated on gateway) |
| Cross-org report views for `super_admin` | Remove — org-scoped only (`org_admin` sees own org) |
| Plan builder UI in workspace | Move to Taskio admin portal (`/v1/platform/plans/*`) |

### Route guard update (example)

```tsx
// Before
const isAdmin = ['manager', 'org_admin', 'super_admin'].includes(user.role);

// After
const isAdmin = ['manager', 'org_admin'].includes(user.role);
const isOrgAdmin = user.role === 'org_admin';
```

Post-login navigation:

```tsx
if (user.role === 'employee') navigate('/employee/dashboard');
else navigate('/admin/dashboard');
// No branch for super_admin
```

---

## 5. Add — Billing & subscription UI

Full API reference: [32-billing-frontend-integration.md](./32-billing-frontend-integration.md).

### New pages / routes (recommended)

| Route | Role | Purpose |
|-------|------|---------|
| `/pricing` | Public | `GET /v1/billing/plans` |
| `/signup` | Public | `POST /v1/auth/register` or checkout after plan pick |
| `/admin/settings/billing` | `org_admin` | Current plan, seats, renewal |
| `/billing/success` | `org_admin` | Stripe return URL after checkout |
| `/billing/cancel` | `org_admin` | Stripe cancel return (optional) |

### API module — `src/api/billing.ts`

| Function | Method | Path | Auth |
|----------|--------|------|------|
| `listPlans()` | GET | `/billing/plans` | Public |
| `validateCoupon(body)` | POST | `/billing/offers/validate` | Public |
| `createCheckout(body)` | POST | `/billing/checkout` | `org_admin` |
| `createPortalSession(body)` | POST | `/billing/portal` | `org_admin` |
| `getSubscription()` | GET | `/billing/subscription` | `org_admin` |
| `getSeatUsage()` | GET | `/billing/usage` | `org_admin` |

### Checkout flow

```
Pricing page → user picks plan + seats
  → POST /billing/checkout { planSlug, seats, interval, couponCode? }
  ← { url: "https://checkout.stripe.com/..." }
  → window.location.href = url
  → Stripe redirects to https://{slug}.taskio.digital/billing/success
  → POST /auth/refresh (get new entitlements in JWT)
```

### Customer portal (manage subscription)

```
Billing settings → "Manage subscription"
  → POST /billing/portal { returnUrl: window.location.href }
  ← { url: "https://billing.stripe.com/..." }
  → open url (new tab or redirect)
```

---

## 6. Feature gating (entitlements)

Gate **navigation and pages** using JWT `entitlements`. Gate **API calls** are enforced server-side — handle errors gracefully.

### Feature keys (stable contract)

| Key | UI area |
|-----|---------|
| `core.pm` | Projects, tasks, Kanban |
| `core.chat` | Communication channels |
| `core.mobile` | Mobile app promo / settings |
| `pm.scrum` | Sprints |
| `pm.epics` | Epics |
| `hr.attendance` | Check-in, attendance |
| `hr.leave` | Leave management |
| `hr.shifts` | Shifts |
| `hr.disputes` | Time disputes |
| `monitor.agent` | Desktop agent download |
| `monitor.screenshots` | Screenshots, monitoring |
| `reports.productivity` | Productivity reports |
| `reports.exports` | CSV/PDF exports |
| `collab.voice` | Voice rooms |
| `collab.meetings` | Video meetings |
| `workspace.notion` | Notion wiki |
| `security.mfa` | MFA setup |
| `security.sso` | SSO settings |
| `security.audit` | Audit logs |
| `integrations.webhooks` | Webhooks |

### Helper

```typescript
export function hasEntitlement(
  entitlements: string[] | undefined,
  key: string,
): boolean {
  return entitlements?.includes(key) ?? false;
}
```

### Sidebar example

```tsx
{hasEntitlement(user.entitlements, 'collab.meetings') && (
  <NavLink to="/employee/meetings">Meetings</NavLink>
)}
{!hasEntitlement(user.entitlements, 'collab.meetings') && (
  <UpgradeNavItem feature="Meetings" plan="Team" />
)}
```

### API error handling

When a gated endpoint is called without entitlement:

```json
{
  "success": false,
  "error": {
    "code": "FEATURE_NOT_AVAILABLE",
    "message": "Your current plan does not include \"monitor.agent\".",
    "feature": "monitor.agent",
    "upgradeUrl": "https://acme.taskio.digital/admin/settings/billing"
  }
}
```

Other billing-related codes:

| Code | UI response |
|------|-------------|
| `FEATURE_NOT_AVAILABLE` | Upgrade prompt → billing settings |
| `SUBSCRIPTION_INACTIVE` | Full-page "Subscribe to continue" |
| `TENANT_SUSPENDED` | Read-only banner + contact support |
| `SEAT_LIMIT_REACHED` | Block invite UI → "Buy more seats" |

---

## 7. Subscription status banner

Read `subscriptionStatus` from JWT (refresh after Stripe return):

| Status | Banner |
|--------|--------|
| `trialing` | "Trial ends in N days" + upgrade CTA |
| `active` | None |
| `past_due` | Red — "Update payment method" → billing portal |
| `canceled` | Orange — "Resubscribe" → checkout |
| `unpaid` | Red — read-only mode indicator |

Show at layout level (`AdminLayout` / `EmployeeLayout`) so all pages see it.

---

## 8. Seat limits (org_admin)

Before inviting users:

```http
GET /v1/billing/usage
→ { "available": true, "used": 8, "purchased": 10 }
```

- Show `8 / 10 seats used` on Users page
- If `available: false`, disable invite and link to checkout with more seats
- On `SEAT_LIMIT_REACHED` from invite API, show same upgrade path

---

## 9. Multi-tenant workspace URL

Each org has a slug. After login or register, users work on:

```
https://{slug}.taskio.digital
```

The gateway resolves tenant from subdomain (or `X-Tenant-Slug` header in dev). Frontend should:

1. Use the current host as `returnUrl` for Stripe portal/checkout
2. Not hardcode a single org domain in production
3. Store tokens per subdomain (localStorage is origin-scoped — correct by default)

---

## 10. File-by-file migration checklist

Use this when updating the existing workspace SPA codebase:

### Routes (`src/routes/`)

- [ ] Remove `/superadmin` route and lazy import
- [ ] Add `/pricing`, `/admin/settings/billing`, `/billing/success`
- [ ] Update `AdminGuard` — `manager` + `org_admin` only
- [ ] Add `OrgAdminGuard` for billing routes

### Auth (`src/stores/authStore.ts`, `src/api/auth.ts`)

- [ ] Parse JWT: `orgPlan`, `subscriptionStatus`, `entitlements`
- [ ] Reject / ignore `aud: 'platform'` tokens if ever present
- [ ] Remove `super_admin` from role type union
- [ ] Refresh token after billing success page load

### API layer

- [ ] Delete `src/api/superAdmin.ts`
- [ ] Add `src/api/billing.ts`
- [ ] Remove `super_admin` from report/task helper role arrays

### Navigation

- [ ] Remove super admin menu item
- [ ] Add Billing under Settings (`org_admin` only)
- [ ] Hide nav items by entitlement (see §6)

### Components (new)

- [ ] `UpgradePrompt` — feature name, required plan, CTA
- [ ] `SubscriptionBanner` — status from JWT
- [ ] `SeatUsageBar` — on Users / invite modal
- [ ] `PricingTable` — public pricing page

### Types (`src/types/`)

```typescript
export type CustomerRole = 'org_admin' | 'manager' | 'employee';

export interface AuthUser {
  id: string;
  email: string;
  role: CustomerRole;
  orgId: string;
  orgPlan?: string;
  subscriptionStatus?: string;
  entitlements?: string[];
}
```

---

## 11. End-to-end flows

### New customer self-signup

```
/pricing → pick plan
  → /signup (register form)
  → POST /auth/register
  ← { workspaceUrl, org, user }
  → redirect to workspaceUrl
  → optional: POST /billing/checkout if paid plan selected at signup
```

### Existing customer upgrades

```
/admin/settings/billing
  → GET /billing/subscription (show current)
  → "Upgrade" → POST /billing/checkout
  → Stripe → /billing/success
  → POST /auth/refresh
  → updated entitlements in UI
```

### Org admin invites employee

```
/admin/users → Invite
  → GET /billing/usage (seats available?)
  → POST /users/invite { email, role: "employee" }
  → on SEAT_LIMIT_REACHED → checkout for more seats
```

---

## 12. What stays the same

These areas are **unchanged** by the platform split (still `/v1/*` workspace APIs):

- Work sessions (`/time/*`)
- Projects & tasks (`/projects/*`, `/tasks/*`)
- Reports (`/reports/*`) — scoped to caller's org
- Communication (`/channels/*`, `/voice/*`)
- Meetings (`/meetings/*`)
- Notion (`/notion/*`)
- Notifications & webhooks
- HR productivity (`/time/shifts`, leave, disputes, etc.)

See [SYSTEM_OVERVIEW_AND_API_GUIDE.md](../SYSTEM_OVERVIEW_AND_API_GUIDE.md) §6 for the full endpoint index.

---

## 13. Testing checklist

- [ ] Login as `employee` — no admin/billing routes
- [ ] Login as `manager` — admin routes, no billing settings
- [ ] Login as `org_admin` — billing page + checkout + portal
- [ ] Feature hidden when not in `entitlements`
- [ ] `FEATURE_NOT_AVAILABLE` shows upgrade prompt
- [ ] Trial banner when `subscriptionStatus === 'trialing'`
- [ ] Seat invite blocked when at limit
- [ ] No `/superadmin` route accessible
- [ ] Register redirects to `{slug}.taskio.digital`
- [ ] Token refresh updates plan after Stripe checkout

---

## 14. Quick reference

| Question | Answer |
|----------|--------|
| Which login endpoint? | `POST /v1/auth/login` only |
| Max customer role? | `org_admin` |
| Where is Taskio staff admin? | Separate app → [33-taskio-admin-portal.md](./33-taskio-admin-portal.md) |
| How to gate features? | JWT `entitlements[]` + handle API error codes |
| Where is billing API? | `/v1/billing/*` — [32-billing](./32-billing-frontend-integration.md) |
| Public pricing? | `GET /v1/billing/plans` (no auth) |
| Swagger | Gateway `/api/docs` — tags: Auth, Users, Billing, … |

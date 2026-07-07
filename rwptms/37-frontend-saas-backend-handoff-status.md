# Frontend SaaS Migration — Backend Handoff & Status

**Audience:** Backend / API / Gateway team  
**Portal:** Customer workspace SPA (`rwptms-portal`)  
**Date:** July 2026  
**Frontend status:** Implemented locally (not yet committed/deployed)

Use this document to verify backend endpoints, JWT claims, and error codes match what the frontend already consumes.

---

## 1. Executive summary

The customer workspace portal was migrated from a single-tenant internal app to a **multi-tenant SaaS product**. The frontend now expects:

| Area | Frontend status | Backend must provide |
|------|-----------------|----------------------|
| Workspace-only auth (`aud=workspace`) | Done | JWT with plan + entitlements |
| Multi-org login (Jira-style) | Done | `org_selection_required`, `select-org`, `switch-org`, `memberships` |
| Self-service signup | Done | `POST /auth/register` → slug + workspaceUrl |
| Billing UI (pricing, checkout, portal) | Done | `/billing/*` endpoints + Stripe webhooks |
| Feature gating by plan | Done | `entitlements[]` in JWT + API error codes |
| Seat limits on invite | Done | `GET /billing/usage` + `SEAT_LIMIT_REACHED` |
| Super-admin removed from customer app | Done | No `super_admin` in workspace JWT |

---

## 2. What was removed (do not restore on workspace plane)

| Removed | Reason |
|---------|--------|
| `/superadmin` route | Taskio staff uses separate admin portal (`admin.taskio.digital`) |
| `src/api/superAdmin.ts` | Platform APIs are `/v1/platform/*`, not workspace |
| `super_admin` role in customer guards | Customer roles: `employee`, `manager`, `org_admin` only |

**Note:** If backend still returns `super_admin` in a workspace JWT, frontend maps it to `employee` as a safety fallback — but this should not happen in production.

---

## 3. Authentication & multi-org

### 3.1 Endpoints the frontend calls

| Method | Path | Auth | Frontend usage |
|--------|------|------|----------------|
| `POST` | `/v1/auth/login` | No | Login, signup auto-login |
| `POST` | `/v1/auth/login/select-org` | No | Org picker after multi-org login |
| `POST` | `/v1/auth/switch-org` | Yes (refresh_token in body) | Header org switcher |
| `GET` | `/v1/auth/memberships` | Yes | Org switcher dropdown |
| `POST` | `/v1/auth/register` | No | Signup page |
| `POST` | `/v1/auth/refresh` | No (refresh_token body) | Token refresh, post-Stripe |
| `POST` | `/v1/auth/logout` | Yes | Logout |
| `GET` | `/v1/auth/me` | Yes | Profile after login |
| `POST` | `/v1/auth/mfa/verify` | No | MFA challenge (supports org context) |

### 3.2 Login request (frontend sends)

```json
{
  "email": "user@example.com",
  "password": "...",
  "orgId": "optional — pre-select org",
  "workspaceSlug": "optional — from subdomain or login host",
  "device_info": { "optional": "..." }
}
```

Frontend auto-injects `workspaceSlug` from hostname when user is on `{slug}.taskio.digital` or `{slug}.localhost:5173`.

### 3.3 Login response outcomes (frontend handles all)

| Outcome | Response `data` shape | Frontend action |
|---------|----------------------|-----------------|
| Invalid credentials | `401 UNAUTHORIZED` | Show error |
| MFA required | `{ status: "mfa_required", mfa_token }` | Redirect to `/mfa` |
| No org access | `403 NO_ORG_ACCESS` | Show "no workspace access" |
| Single org | `{ access_token, refresh_token, orgId, slug, role, workspaceUrl }` | Store tokens → redirect to workspace |
| Multiple orgs | `{ status: "org_selection_required", login_session, memberships[] }` | Show org picker → `select-org` |

**Membership object expected:**

```typescript
{
  orgId: string;
  orgName: string;
  slug: string;
  role: 'employee' | 'manager' | 'org_admin';
  userId?: string;
  workspaceUrl: string;  // e.g. "https://acme.taskio.digital"
}
```

Frontend accepts snake_case aliases: `org_id`, `org_name`, `workspace_url`, `user_id`.

### 3.4 Select-org request

```json
{
  "login_session": "<from login response>",
  "orgId": "<selected org>"
}
```

**Expected response:** Same as single-org login success (tokens + workspace context).

### 3.5 Switch-org request

```json
{
  "orgId": "<target org>",
  "refresh_token": "<current refresh token>"
}
```

**Expected response:** New tokens scoped to target org + `workspaceUrl` for redirect.

### 3.6 Register request

```json
{
  "orgName": "Acme Corp",
  "email": "admin@acme.com",
  "password": "...",
  "firstName": "Jane",
  "lastName": "Doe",
  "timezone": "Africa/Cairo"
}
```

**Expected response:**

```json
{
  "orgId": "...",
  "slug": "acme",
  "workspaceUrl": "https://acme.taskio.digital",
  "user": { "id", "email", "role": "org_admin", ... },
  "organization": { "id", "slug", "name", ... }
}
```

Frontend then auto-logs in and redirects to workspace. If user picked a paid plan on `/pricing`, redirect goes to `/admin/settings/billing?plan=...`.

### 3.7 Hostname behavior

| Host | Purpose |
|------|---------|
| `login.taskio.digital` | Central login — org picker when 2+ memberships |
| `{slug}.taskio.digital` | Workspace — auto-select org from subdomain |
| `portal.taskio.digital` | Marketing / pricing / signup |

Gateway should treat `login`, `portal`, `api`, `ws`, `rtc`, `app`, `admin` as **non-tenant** subdomains.

---

## 4. JWT claims (critical for gating)

After login, refresh, select-org, or switch-org, the **access token** must include:

```typescript
{
  sub: string;              // users.id for selected org membership
  aud: 'workspace';         // REQUIRED — frontend ignores platform tokens for billing claims
  org: string;              // organization id
  role: 'org_admin' | 'manager' | 'employee';
  orgPlan: string;          // e.g. "free" | "team" | "business" | "enterprise"
  subscriptionStatus: string; // see §6
  entitlements: string[];   // feature keys — see §5
  trialEndsAt?: string;     // ISO date — for trial banner
  jti: string;
  iat: number;
  exp: number;
}
```

**Backend verification:**

- [ ] `aud=workspace` on all customer portal tokens
- [ ] `entitlements[]` updated immediately after Stripe webhook (refresh must return new claims)
- [ ] `orgPlan` and `subscriptionStatus` present on free/trial orgs too
- [ ] `trialEndsAt` set when `subscriptionStatus === 'trialing'`

Frontend reads claims from JWT (no extra API call for gating). `/auth/me` may also return `orgPlan`, `subscriptionStatus`, `entitlements`, `trialEndsAt` but JWT is the source of truth after merge.

---

## 5. Feature entitlements matrix

These keys are defined in frontend (`src/types/billing.ts`) and used for **route guards + sidebar visibility**.

| Entitlement key | UI areas gated | Min role (if any) |
|-----------------|----------------|-------------------|
| `core.pm` | Tasks, projects, kanban, teams | — |
| `core.chat` | Communication / channels | — |
| `core.mobile` | (reserved — mobile app) | — |
| `pm.scrum` | (reserved) | — |
| `pm.epics` | (reserved) | — |
| `hr.attendance` | Work session, time history, HR today/attendance | — |
| `hr.leave` | Leave pages, leave management | manager for admin |
| `hr.shifts` | (reserved) | — |
| `hr.disputes` | Disputes, dispute review | manager for review |
| `monitor.agent` | Desktop agent download | — |
| `monitor.screenshots` | Screenshots, activity monitor, monitoring policy | manager/org_admin for policy |
| `reports.productivity` | Dashboards, reports, productivity, compliance | — |
| `reports.exports` | Reports export | manager |
| `collab.voice` | Voice rooms (via chat) | — |
| `collab.meetings` | Video meetings | — |
| `workspace.notion` | Notion / workspace wiki | — |
| `security.mfa` | (reserved — MFA settings) | — |
| `security.sso` | (reserved) | — |
| `security.audit` | Audit logs | org_admin |
| `integrations.webhooks` | Webhooks | org_admin |

**Gating behavior:**

- Missing entitlement → nav item hidden + route shows upgrade prompt
- Direct URL to gated route → `UpgradePrompt` with link to `/admin/settings/billing`
- Authenticated but empty `entitlements[]` → treat as **no features** (strict gate)

**Backend verification:**

- [ ] Plan → entitlement mapping matches this key list
- [ ] Free plan returns minimal entitlements (or empty array)
- [ ] Upgrading plan adds keys without requiring re-login (refresh sufficient)

---

## 6. Subscription status handling

| `subscriptionStatus` | Frontend UI |
|---------------------|-------------|
| `trialing` | Blue banner: "Trial ends in N days" + upgrade link |
| `active` | No banner |
| `past_due` | Red banner: "Update payment method" → billing settings |
| `canceled` | Orange banner + **full app block** (`SubscriptionInactivePage`) |
| `unpaid` | Red banner: read-only indicator |
| `suspended` | Red `TenantSuspendedBanner`: account suspended |

**Backend verification:**

- [ ] All statuses above are valid JWT values
- [ ] `canceled` blocks workspace usage (frontend enforces; API should also reject writes)
- [ ] `suspended` is distinct from `canceled`

---

## 7. Billing API contract

### 7.1 Endpoints the frontend calls

| Method | Path | Auth | Page / component |
|--------|------|------|------------------|
| `GET` | `/v1/billing/plans` | **No** | `/pricing`, billing settings |
| `POST` | `/v1/billing/offers/validate` | **No** | Billing settings, signup flow |
| `POST` | `/v1/billing/checkout` | Yes | Billing settings, upgrade CTAs |
| `POST` | `/v1/billing/portal` | Yes | "Manage billing" (Stripe portal) |
| `GET` | `/v1/billing/subscription` | Yes | `/admin/settings/billing` |
| `GET` | `/v1/billing/usage` | Yes | User management, billing settings |

### 7.2 Checkout request

```json
{
  "planSlug": "team",
  "seats": 10,
  "interval": "monthly",
  "couponCode": "LAUNCH20"
}
```

**Expected response:** `{ "url": "https://checkout.stripe.com/..." }`

Frontend redirects browser to Stripe. Success/cancel URLs should land on:

- Success: `{origin}/billing/success`
- Cancel: `{origin}/billing/cancel`

### 7.3 Portal session request

```json
{
  "returnUrl": "https://acme.taskio.digital/admin/settings/billing?from_portal=1"
}
```

**Expected response:** `{ "url": "https://billing.stripe.com/..." }`

Frontend opens in new tab. On return with `?from_portal=1`, calls `POST /auth/refresh` + `GET /auth/me` to update entitlements.

### 7.4 Subscription response (used by billing settings)

```typescript
{
  orgId: string;
  planSlug: 'free' | 'team' | 'business' | 'enterprise';
  status: SubscriptionStatus;
  features: { key: string; enabled: boolean; limitValue: number | null }[];
  maxUsers: number | null;
  seatsPurchased: number;
  seatsUsed: number;
  billingInterval: 'monthly' | 'annual';
  pricePerSeat: string;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
}
```

### 7.5 Seat usage response (used by user invite)

```typescript
{
  available: boolean;   // false = disable invite button
  used: number;
  purchased: number;
}
```

**Backend verification:**

- [ ] `GET /billing/plans` is public (no auth header)
- [ ] Checkout success webhook updates subscription before user hits `/billing/success`
- [ ] `POST /auth/refresh` after checkout returns updated `entitlements[]`
- [ ] `GET /billing/usage` reflects real seat count
- [ ] Invite blocked at gateway when seats full

---

## 8. Billing error codes (API → frontend)

Frontend parses these from `error.code` in API responses:

| Code | When backend should return | Frontend behavior |
|------|---------------------------|-------------------|
| `FEATURE_NOT_AVAILABLE` | User calls API for feature not in plan | Upgrade prompt; optional `feature` + `upgradeUrl` in error |
| `SUBSCRIPTION_INACTIVE` | Org subscription not usable | Full-page subscribe prompt |
| `TENANT_SUSPENDED` | Org suspended by platform | Suspended banner |
| `SEAT_LIMIT_REACHED` | Invite when no seats left | Toast + link to billing settings |

**Error shape expected:**

```json
{
  "success": false,
  "error": {
    "code": "FEATURE_NOT_AVAILABLE",
    "message": "Your current plan does not include \"monitor.agent\".",
    "feature": "monitor.agent",
    "upgradeUrl": "https://acme.taskio.digital/admin/settings/billing",
    "requestId": "..."
  }
}
```

**Backend verification:**

- [ ] All four codes implemented on relevant endpoints
- [ ] `SEAT_LIMIT_REACHED` on `POST /users/invite` (or equivalent)
- [ ] `FEATURE_NOT_AVAILABLE` on gated feature APIs (tasks, chat, HR, etc.)

---

## 9. New routes & pages (frontend)

| Route | Access | Purpose |
|-------|--------|---------|
| `/pricing` | Public | Plan comparison |
| `/signup` | Public | Org registration |
| `/login/select-org` | Public (session) | Multi-org picker |
| `/admin/settings/billing` | org_admin | Subscription management |
| `/billing/success` | Authenticated | Post-Stripe; refreshes JWT |
| `/billing/cancel` | Authenticated | Checkout canceled |

---

## 10. End-to-end flows to test together

### Flow A — New customer signup

```
1. GET  /billing/plans          → show pricing
2. POST /auth/register          → create org + org_admin user
3. POST /auth/login             → get workspace JWT
4. Redirect to https://{slug}.taskio.digital
5. (optional) POST /billing/checkout if paid plan selected
6. Stripe → /billing/success
7. POST /auth/refresh           → entitlements updated in UI
```

### Flow B — Multi-org login

```
1. POST /auth/login             → org_selection_required + memberships[]
2. POST /auth/login/select-org  → tokens for chosen org
3. Redirect to workspaceUrl
4. GET  /auth/memberships         → populate org switcher (2+ orgs)
5. POST /auth/switch-org        → switch without full re-login
```

### Flow C — Upgrade existing customer

```
1. GET  /billing/subscription   → current plan on billing page
2. POST /billing/checkout       → Stripe
3. Stripe webhook               → update org plan (backend)
4. /billing/success → POST /auth/refresh
5. UI shows new nav items from entitlements[]
```

### Flow D — Seat limit on invite

```
1. GET  /billing/usage          → { used: 10, purchased: 10, available: false }
2. Frontend disables invite button
3. POST /users/invite           → 402/403 SEAT_LIMIT_REACHED if forced
4. User goes to /admin/settings/billing → buy more seats
```

---

## 11. Backend verification checklist

Copy this into your QA ticket:

### Auth & JWT

- [ ] `POST /auth/login` returns all three outcomes (success, mfa, org_selection)
- [ ] Subdomain login auto-selects org when `workspaceSlug` matches membership
- [ ] `POST /auth/login/select-org` works with `login_session`
- [ ] `POST /auth/switch-org` returns new tokens for target org
- [ ] `GET /auth/memberships` returns all active orgs for user
- [ ] `POST /auth/register` returns `slug` + `workspaceUrl`
- [ ] JWT has `aud=workspace`, `orgPlan`, `subscriptionStatus`, `entitlements[]`
- [ ] `POST /auth/refresh` returns updated claims after billing change
- [ ] Platform tokens (`aud=platform`) are rejected on workspace routes

### Billing

- [ ] `GET /billing/plans` public, sorted plans with pricing + features
- [ ] `POST /billing/offers/validate` validates coupon codes
- [ ] `POST /billing/checkout` returns Stripe URL
- [ ] `POST /billing/portal` returns Stripe customer portal URL
- [ ] `GET /billing/subscription` returns full org entitlements
- [ ] `GET /billing/usage` accurate seat counts
- [ ] Stripe webhooks update subscription before frontend refresh

### Entitlements & errors

- [ ] Plan entitlements match keys in §5
- [ ] `FEATURE_NOT_AVAILABLE` on gated APIs
- [ ] `SEAT_LIMIT_REACHED` on invite over limit
- [ ] `TENANT_SUSPENDED` when org suspended
- [ ] `SUBSCRIPTION_INACTIVE` when subscription unusable

### Roles

- [ ] `employee` — no `/admin/*` access
- [ ] `manager` — admin routes except billing settings
- [ ] `org_admin` — billing settings + checkout + portal
- [ ] No `super_admin` on workspace plane

---

## 12. Frontend implementation status (by feature)

| Feature | Status | Key files |
|---------|--------|-----------|
| Multi-org login + org picker | ✅ Done | `LoginPage`, `OrgSelectPage`, `OrgPicker` |
| Org switcher in header | ✅ Done | `OrgSwitcher.tsx` |
| Workspace subdomain redirect | ✅ Done | `workspaceUrl.ts`, `postAuthNavigation.ts` |
| Signup + register | ✅ Done | `SignupPage.tsx`, `auth.ts` |
| Public pricing page | ✅ Done | `PricingPage.tsx`, `PricingTable.tsx` |
| Billing settings (org_admin) | ✅ Done | `BillingSettingsPage.tsx` |
| Stripe checkout redirect | ✅ Done | `billing.ts` → `createCheckout` |
| Stripe portal (manage billing) | ✅ Done | `createPortalSession` |
| Post-checkout JWT refresh | ✅ Done | `BillingSuccessPage.tsx` |
| Entitlement route gates | ✅ Done | `entitlementRoutes.tsx`, `router.tsx` |
| Sidebar entitlement filter | ✅ Done | `Sidebar.tsx` |
| Subscription status banners | ✅ Done | `SubscriptionBanner.tsx` |
| Tenant suspended banner | ✅ Done | `TenantSuspendedBanner.tsx` |
| Canceled subscription block | ✅ Done | `SubscriptionInactivePage.tsx` |
| Upgrade prompt on gated pages | ✅ Done | `EntitlementGate.tsx`, `UpgradePrompt.tsx` |
| Seat usage on user management | ✅ Done | `UserManagementPage.tsx`, `SeatUsageBar.tsx` |
| Billing error handling | ✅ Done | `billingErrors.ts` |
| Super-admin removal | ✅ Done | `SuperAdminPage` deleted |
| JWT claim parsing | ✅ Done | `entitlements.ts`, `authClaims.ts` |
| Dev tenant subdomain proxy | ✅ Done | `vite.config.ts`, `env.ts` |
| i18n (EN + AR) for billing/auth | ✅ Done | `i18n.ts` |

---

## 13. Not yet done / open items

| Item | Owner | Notes |
|------|-------|-------|
| Git commit & deploy | Frontend | All changes local only |
| E2E test with live Stripe | Both | Needs staging environment |
| Legacy `SuperAdmin` types in `types/index.ts` | Frontend | Harmless cleanup |
| Some reserved entitlements (`pm.scrum`, `security.sso`) | Both | Keys defined; UI not wired yet |

---

## 14. Related docs

| Doc | Purpose |
|-----|---------|
| [35-customer-portal-saas-frontend-guide.md](./35-customer-portal-saas-frontend-guide.md) | Full frontend migration guide |
| [36-multi-org-login.md](./36-multi-org-login.md) | Multi-org architecture |
| [32-billing-frontend-integration.md](./32-billing-frontend-integration.md) | Billing API detail |
| [01-auth.md](./01-auth.md) | Auth flows |
| [SYSTEM_OVERVIEW_AND_API_GUIDE.md](./SYSTEM_OVERVIEW_AND_API_GUIDE.md) | Full API index |

---

## 15. Contact / questions for backend

When reviewing, please confirm or flag:

1. Are all entitlement keys in §5 issued correctly per plan?
2. Does `POST /auth/refresh` always return fresh `entitlements[]` after Stripe webhook?
3. Is `GET /billing/plans` reachable without auth from the SPA origin (CORS)?
4. Does subdomain login send `workspaceSlug` resolution correctly through the gateway?
5. Are billing error codes (§8) implemented on invite + feature APIs?

**Frontend repo path:** `rwptms-portal/`  
**API base expected:** `https://api.taskio.digital/v1` (or proxied `/v1` in dev)

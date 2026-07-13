# Company Admin Portal — Change Tenant Plan + Full Capabilities

**Audience:** Frontend engineers building the Taskio **company admin** SPA (not in this backend repo).  
**API base:** `{VITE_PLATFORM_API_URL}` → e.g. `http://localhost:3000/v1/platform`  
**Auth:** Platform JWT (`aud: "platform"`) — store as `platform_access_token` / `platform_refresh_token`  
**Role for writes:** `platform_admin` only

Backend already supports everything below. You only build the UI + API client.

---

## Verdict

No new billing backend is required to change a tenant to another plan.

| Layer | What exists |
|-------|-------------|
| Gateway | `PATCH /v1/platform/tenants/:orgId/subscription` |
| Billing | Accepts `planSlug` or `planId`, seats, status, interval |
| Side effect | Emits `billing.subscription.changed` (entitlements refresh server-side) |

**UI note:** After a plan change, the **customer** must refresh their session so their workspace JWT picks up new entitlements.

```mermaid
sequenceDiagram
  participant Admin as AdminPortal
  participant GW as Gateway
  participant Bill as billing_svc
  participant User as user_svc
  Admin->>GW: PATCH /v1/platform/tenants/:orgId/subscription
  Note over Admin,GW: Bearer platform JWT
  GW->>Bill: UPDATE_ORG_SUBSCRIPTION
  Bill->>Bill: Update planId seats status
  Bill-->>GW: Updated subscription
  Bill->>User: billing.subscription.changed
  GW-->>Admin: wrapResponse subscription
```

---

## Env

```env
VITE_PLATFORM_API_URL=http://localhost:3000/v1
# or production:
# VITE_PLATFORM_API_URL=https://api.taskio.digital/v1
```

All paths below are appended after `/v1` (or use base already ending in `/platform` and drop the `/platform` prefix).

---

## Auth (required first)

### Login

```http
POST /v1/platform/auth/login
Content-Type: application/json

{ "email": "admin@taskio.digital", "password": "..." }
```

**Response `data`:**
```json
{
  "accessToken": "eyJ...",
  "refreshToken": "eyJ...",
  "operatorId": "uuid",
  "role": "platform_admin"
}
```

### Refresh / logout

```http
POST /v1/platform/auth/refresh
{ "refreshToken": "..." }

POST /v1/platform/auth/logout
{ "refreshToken": "..." }
```

Every other call:

```http
Authorization: Bearer <accessToken>
```

---

## Priority 1 — Change Plan (ship first)

### 1. List plans (dropdown)

```http
GET /v1/platform/plans
```

Use `id`, `slug`, `name` for the select.

### 2. Load tenant detail

```http
GET /v1/platform/tenants/:orgId
```

**Response `data` (shape):**
```typescript
{
  org: {
    id: string;
    name: string;
    slug: string;
    isActive: boolean;
    timezone?: string;
    tenantTier?: string;
    customDomain?: string | null;
  };
  subscription: {
    planId?: string;
    planSlug?: string;
    status?: string;
    seatsPurchased?: number;
    seatsUsed?: number;
    billingInterval?: 'monthly' | 'annual' | 'yearly';
    currentPeriodEnd?: string;
    customPricePerSeat?: string | null;
  } | null;
  entitlements: {
    planSlug?: string;
    features?: Array<{ key: string; enabled: boolean; limitValue?: number | null }>;
  } | null;
}
```

### 3. Apply plan change

```http
PATCH /v1/platform/tenants/:orgId/subscription
Content-Type: application/json

{
  "planSlug": "business",
  "seatsPurchased": 25,
  "status": "active",
  "billingInterval": "monthly"
}
```

**Body fields (all optional — send what changed):**

| Field | Type | Notes |
|-------|------|--------|
| `planSlug` | string | Prefer this for dropdown |
| `planId` | UUID | Alternative to slug |
| `seatsPurchased` | number | |
| `customPricePerSeat` | string | Enterprise custom price |
| `status` | `trialing` \| `active` \| `past_due` \| `canceled` \| `unpaid` \| `paused` | |
| `billingInterval` | `monthly` \| `annual` | |

**Response `data`:** updated subscription object.

**UI (Tenant Detail → Subscription tab):**
1. Show current plan / status / seats
2. Plan select from `GET /plans`
3. Seats + interval + status inputs
4. Confirm → `PATCH .../subscription` → reload `GET .../tenants/:orgId`
5. Toast: *Customer should refresh session for new entitlements*

### Related tenant APIs

```http
GET  /v1/platform/tenants?page=1&limit=20&search=acme&isActive=true
PATCH /v1/platform/tenants/:orgId/status
{ "isActive": false }

POST /v1/platform/tenants
{
  "orgName": "Acme",
  "adminEmail": "admin@acme.com",
  "adminFirstName": "Jane",
  "adminLastName": "Doe",
  "planSlug": "free",
  "seats": 5,
  "billingInterval": "monthly",
  "sendInviteEmail": true
}
```

---

## Priority 2 — Feature overrides (tenant tab)

```http
GET    /v1/platform/tenants/:orgId/feature-overrides
POST   /v1/platform/tenants/:orgId/feature-overrides
{ "featureKey": "collab.meetings", "enabled": true, "limitValue": 100 }

DELETE /v1/platform/tenants/:orgId/feature-overrides/:featureKey
```

URL-encode keys that contain dots.

---

## Priority 3 — Full admin capability map

Wire these modules under `/v1/platform` (same Bearer token).

| Capability | Method | Path |
|------------|--------|------|
| Dashboard stats | GET | `/stats` |
| Analytics (MRR) | GET | `/analytics` |
| Tenants list | GET | `/tenants` |
| Tenant detail | GET | `/tenants/:orgId` |
| Provision | POST | `/tenants` |
| Activate / deactivate | PATCH | `/tenants/:orgId/status` |
| **Change plan** | PATCH | `/tenants/:orgId/subscription` |
| Enterprise tier | PATCH | `/tenants/:orgId/tenant` |
| Feature overrides | GET/POST/DELETE | `/tenants/:orgId/feature-overrides` |
| Plans list | GET | `/plans` |
| Create / edit plan | POST / PATCH | `/plans`, `/plans/:planId` |
| Plan features | PUT | `/plans/:planId/features` |
| Plan pricing | PUT | `/plans/:planId/pricing` |
| Publish to Stripe | POST | `/plans/:planId/publish` |
| Plan subscribers | GET | `/plans/:planId/subscribers` |
| All subscriptions | GET | `/subscriptions?page&limit&status` |
| Coupons | GET/POST/PATCH | `/coupons` |
| Support tickets | GET | `/support/tickets` |
| Audit | GET | `/audit-events` |
| Operators | GET/POST/PATCH | `/operators` |
| Compliance deletions | GET/POST | `/compliance/deletion-requests` |

**Role rule:** writes (plan change, provision, plan builder, coupons) = `platform_admin`.  
`platform_support` = read + support queue.

---

## Suggested frontend file layout

```
src/
  api/
    client.ts              # axios + Bearer + refresh
    billing-admin.ts       # plans, tenants, subscription, overrides, coupons…
    platform-auth.ts       # login / refresh / logout
  pages/
    LoginPage.tsx
    DashboardPage.tsx
    tenants/
      TenantsListPage.tsx
      TenantDetailPage.tsx   # tabs: Profile | Subscription | Overrides
      ProvisionTenantPage.tsx
    plans/
      PlansListPage.tsx
      PlanEditorPage.tsx
    subscriptions/
      SubscriptionsPage.tsx
    coupons/
      CouponsListPage.tsx
    support/
      SupportListPage.tsx
  components/
    tenants/
      SubscriptionTab.tsx    # Change Plan form
      FeatureOverridesTab.tsx
```

### Example API helpers

```typescript
// overrideSubscription
await api.patch(`/platform/tenants/${orgId}/subscription`, {
  planSlug: 'business',
  seatsPurchased: 25,
  status: 'active',
  billingInterval: 'monthly',
});

// listPlans
const plans = await api.get('/platform/plans'); // data.data

// getTenant
const detail = await api.get(`/platform/tenants/${orgId}`); // { org, subscription, entitlements }
```

---

## Delivery order (checklist)

- [ ] Platform login + token storage + refresh interceptor
- [ ] `listPlans`, `getTenant`, `overrideSubscription` API helpers
- [ ] Tenants list → tenant detail
- [ ] **Subscription tab — Change Plan form** (MVP)
- [ ] Feature overrides tab
- [ ] Plans list + editor
- [ ] Global subscriptions list
- [ ] Coupons, support, dashboard analytics, operators

---

## Out of scope

- New backend endpoint for change plan (already exists)
- Customer workspace billing (`POST /v1/billing/checkout`) — different portal
- Platform admin portal ≠ customer org admin settings

---

## Backend docs (reference)

In the backend repo:

- `docs/frontend/02-TASKIO-PLATFORM-ADMIN-PORTAL.md`
- `docs/frontend/api-reference/platform-admin-api.md`
- `docs/frontend/apps/billing-svc/platform-admin-portal.md`
- `docs/api/32-billing-frontend-integration.md`
- `docs/api/33-taskio-admin-portal.md`

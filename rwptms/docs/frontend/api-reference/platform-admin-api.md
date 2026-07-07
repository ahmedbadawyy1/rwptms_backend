# Platform Admin API — Request & Response

Base: **`/v1/platform`**  
Auth: **`Authorization: Bearer <platform_access_token>`** (`aud: platform`)

Role legend: **A** = `platform_admin` only · **S** = `platform_support` or `platform_admin` · **—** = any authenticated operator

---

## Auth — `/v1/platform/auth`

### POST `/auth/login`

| | |
|---|---|
| **Auth** | None (public) |
| **Body** | `{ email: string, password: string }` — password min 8 chars |
| **Response `data`** | `{ accessToken, refreshToken, expiresIn, operatorId, role }` |
| **Errors** | `UNAUTHORIZED` invalid credentials · `FORBIDDEN` suspended/locked |
| **Frontend** | Store tokens; decode JWT for `role`; redirect to dashboard |

```json
{
  "success": true,
  "data": {
    "accessToken": "eyJ...",
    "refreshToken": "rt_...",
    "expiresIn": 3600,
    "operatorId": "f1e2d3c4-b5a6-9788-7654-3210fedcba98",
    "role": "platform_admin"
  }
}
```

### POST `/auth/refresh`

| | |
|---|---|
| **Auth** | None |
| **Body** | `{ refreshToken: string }` |
| **Response `data`** | New `{ accessToken, refreshToken, expiresIn }` |
| **Frontend** | Replace stored tokens on 401 retry |

### POST `/auth/logout`

| | |
|---|---|
| **Auth** | Bearer required |
| **Body** | None |
| **Response `data`** | `{ message: string }` |
| **Frontend** | Clear tokens; redirect `/login` |

---

## Analytics — `/v1/platform/analytics`

### GET `/analytics`

| | |
|---|---|
| **Role** | **S** |
| **Query** | None |
| **Response `data`** | See below |
| **Frontend** | Dashboard KPI cards |

```typescript
{
  totalSubscriptions: number;
  byStatus: Record<string, number>;  // active, trialing, past_due, canceled, ...
  mrr: number;                        // USD estimate
  activeTenants: number;
  orgCount?: number;
  userCount?: number;
}
```

---

## Tenants — `/v1/platform/tenants`

### GET `/tenants`

| | |
|---|---|
| **Role** | **S** |
| **Query** | `page?`, `limit?`, `search?`, `isActive?` (`"true"` \| `"false"`) |
| **Response `data`** | `{ items: OrgSummary[], total, page, limit }` |
| **Frontend** | Tenant table with pagination + search debounce |

**`items[]` fields (typical):**

```typescript
{
  id: string;           // orgId
  name: string;
  slug: string;
  isActive: boolean;
  plan?: string;
  createdAt: string;
  memberCount?: number;
}
```

### GET `/tenants/:orgId`

| | |
|---|---|
| **Role** | **S** |
| **Path** | `orgId` — UUID |
| **Response `data`** | `{ org, subscription, entitlements }` |
| **Frontend** | Tenant detail tabs (profile, billing, overrides) |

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
    // ...
  };
  subscription: {
    planSlug?: string;
    status?: string;
    seatsPurchased?: number;
    billingInterval?: 'monthly' | 'annual';
    currentPeriodEnd?: string;
  } | null;
  entitlements: {
    features?: Array<{ key: string; enabled: boolean; limitValue?: number | null }>;
    planSlug?: string;
  } | null;
}
```

### POST `/tenants`

| | |
|---|---|
| **Role** | **A** |
| **Body** | Provision payload (below) |
| **Response `data`** | Provision result (below) |
| **Errors** | `VALIDATION_ERROR` · `PROVISION_FAILED` · `CONFLICT` (suspended admin) |
| **Frontend** | Wizard step 3 success screen; **do not retry** on success |

**Request body:**

```typescript
{
  orgName: string;          // min 2 chars
  adminEmail: string;
  adminFirstName: string;
  adminLastName: string;
  timezone?: string;        // default "UTC"
  planSlug?: string;        // default "free"
  seats?: number;           // default 1
  billingInterval?: 'monthly' | 'annual';
  sendInviteEmail?: boolean; // default true
}
```

**Response `data`:**

```typescript
{
  orgId: string;
  slug: string;
  workspaceUrl: string;     // e.g. "https://acme.taskio.digital"
  adminUserId: string;
  authUserId: string;
  adminEmail: string;
  inviteToken: string | null;
  linkedExistingAccount: boolean;
  message: string;
}
```

### PATCH `/tenants/:orgId/status`

| | |
|---|---|
| **Role** | **A** |
| **Body** | `{ isActive: boolean }` |
| **Response `data`** | Updated org record |
| **Frontend** | Confirm modal; refresh tenant row |

### PATCH `/tenants/:orgId/subscription`

| | |
|---|---|
| **Role** | **A** |
| **Body** | Enterprise override — any of: |

```typescript
{
  planId?: string;              // UUID
  planSlug?: string;
  seatsPurchased?: number;
  customPricePerSeat?: string;
  status?: 'trialing' | 'active' | 'past_due' | 'canceled' | 'unpaid' | 'paused';
  billingInterval?: 'monthly' | 'annual';
}
```

| **Response `data`** | Updated subscription |
| **Frontend** | Billing override form on tenant detail |

### PATCH `/tenants/:orgId/tenant`

| | |
|---|---|
| **Role** | **A** |
| **Body** | `{ tenantTier?, dbConnectionKey?, customDomain? }` |
| **Response `data`** | Updated org tenant settings |
| **Frontend** | Enterprise settings panel |

```typescript
{
  tenantTier?: 'shared' | 'dedicated_schema' | 'dedicated_instance' | 'on_prem';
  dbConnectionKey?: string | null;
  customDomain?: string | null;
}
```

---

## Plan builder — `/v1/platform`

All routes require **A**.

### GET `/features`

| **Response `data`** | `Feature[]` — `{ id, key, name, description?, category?, sortOrder?, isActive }` |

### POST `/features`

| **Body** | `{ key, name, description?, category?, sortOrder? }` |
| **Response `data`** | Created feature |

### GET `/plans`

| **Response `data`** | `Plan[]` with nested `pricing[]`, `features[]`, `offers[]` (includes hidden plans) |

### POST `/plans`

| **Body** | `{ slug, name, description?, tagline?, maxUsers?, maxProjects?, maxStorageGb?, trialDays?, minSeats?, isPublic?, sortOrder?, deploymentType? }` |
| **Response `data`** | Created plan |

### PATCH `/plans/:planId`

| **Body** | Partial `{ name?, tagline?, maxUsers?, isPublic?, isActive? }` |
| **Response `data`** | Updated plan |

### PUT `/plans/:planId/features`

| **Body** | `{ features: [{ featureKey, enabled, limitValue? }] }` |
| **Response `data`** | Updated feature assignments |

### PUT `/plans/:planId/pricing`

| **Body** | `{ pricing: [{ interval: 'monthly'|'annual', pricePerSeat, currency? }] }` |
| **Response `data`** | Updated pricing rows |

### POST `/plans/:planId/publish`

| **Body** | None |
| **Response `data`** | Plan with `stripeProductId` populated |
| **Frontend** | Disable publish button until pricing set |

### GET `/plans/:planId/subscribers`

| | |
|---|---|
| **Role** | **A** |
| **Query** | `page?`, `limit?`, `status?` (`trialing` \| `active` \| `past_due` \| `canceled` \| `unpaid` \| `paused`) |
| **Response `data`** | See below |
| **Frontend** | “Subscribers” tab/panel on plan detail — orgs currently on this plan |

```typescript
{
  plan: { id: string; slug: string; name: string };
  items: {
    orgId: string;
    orgName: string | null;      // enriched from user-svc
    orgSlug: string | null;
    orgIsActive: boolean | null;
    status: string;
    seatsPurchased: number;
    seatsUsed: number;
    billingInterval: 'monthly' | 'annual';
    pricePerSeat: string;
    billingEmail: string | null;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    subscribedAt: string;
  }[];
  total: number;
  page: number;
  limit: number;
}
```

| **Errors** | `NOT_FOUND` — invalid `planId` |

### POST `/plans/:planId/offers`

| **Body** | `{ name, offerType, discountPercent?, discountAmount?, couponCode?, durationMonths?, trialDaysOverride?, validFrom?, validUntil?, maxRedemptions?, isPublic?, orgId? }` |
| **Response `data`** | Created offer |

### PATCH `/offers/:offerId`

| **Body** | `{ isActive?, validUntil? }` |
| **Response `data`** | Updated offer |

### GET `/subscriptions`

| **Query** | `page?`, `limit?` (max 100), `status?` (`trialing` \| `active` \| `past_due` \| `canceled` \| `unpaid` \| `paused`) |
| **Response `data`** | `{ items: SubscriptionRow[], total, page, limit }` |

### POST `/tenants/:orgId/feature-overrides`

| **Body** | `{ featureKey, enabled, limitValue?, expiresAt? }` |
| **Response `data`** | Saved override |
| **Frontend** | Toggle in tenant entitlements panel |

### GET `/tenants/:orgId/feature-overrides`

| **Response `data`** | `FeatureOverride[]` |

### DELETE `/tenants/:orgId/feature-overrides/:featureKey`

| **Response `data`** | `{ deleted: true }` or removed record |
| **Frontend** | URL-encode feature keys with dots |

---

## Coupons — `/v1/platform/coupons`

All routes require **A**.

### GET `/coupons`

| **Query** | `page?`, `limit?`, `planId?` |
| **Response `data`** | `{ items, total, page, limit }` |

**`items[]` (typical):**

```typescript
{
  id: string;
  couponCode: string;
  name: string;
  discountPercent: string | null;
  durationMonths: number | null;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  redemptionsUsed: number;
  isActive: boolean;
  isPublic: boolean;
  planId: string;
  plan?: { id: string; slug: string; name: string };
}
```

### GET `/coupons/:id`

| | |
|---|---|
| **Path** | `id` — coupon offer UUID |
| **Response `data`** | Single coupon offer (same shape as list item, includes `plan`) |
| **Frontend** | Pre-fill coupon edit form |
| **Errors** | `NOT_FOUND` |

### POST `/coupons`

| **Body** | |

```typescript
{
  couponCode: string;       // min 3, stored uppercase
  name: string;
  planId: string;           // UUID
  offerType?: string;
  discountPercent?: string;
  durationMonths?: number;
  validFrom?: string;       // ISO8601
  validUntil?: string;
  maxRedemptions?: number;
  isPublic?: boolean;
}
```

| **Response `data`** | Created coupon offer record |
| **Errors** | `CONFLICT` — duplicate `couponCode` (HTTP 409) |

### PATCH `/coupons/:id`

| **Body** | Partial update — **cannot** change `couponCode` or `planId` |

```typescript
{
  name?: string;
  description?: string;
  discountPercent?: string;
  durationMonths?: number;
  validFrom?: string;       // ISO8601
  validUntil?: string;
  maxRedemptions?: number;
  isActive?: boolean;
  isPublic?: boolean;
}
```

| **Response `data`** | Updated coupon (includes `plan`) |
| **Errors** | `NOT_FOUND` |

### GET `/coupons/:id/orgs`

| | |
|---|---|
| **Path** | `id` — coupon offer UUID |
| **Query** | `page?`, `limit?` |
| **Response `data`** | Orgs that redeemed this coupon |
| **Frontend** | “Redemptions” tab on coupon detail |

```typescript
{
  coupon: {
    id: string;
    couponCode: string;
    name: string;
    redemptionsUsed: number;
    maxRedemptions: number | null;
  };
  items: {
    orgId: string;
    orgName: string | null;      // enriched from user-svc
    orgSlug: string | null;
    orgIsActive: boolean | null;
    status: string;
    planSlug: string | null;
    planName: string | null;
    seatsPurchased: number;
    seatsUsed: number;
    billingEmail: string | null;
    subscribedAt: string;
  }[];
  total: number;
  page: number;
  limit: number;
}
```

> Orgs appear here when checkout sets `appliedOfferId` on their subscription. `redemptionsUsed` on the coupon may be higher than `total` if a redemption did not complete checkout.

| **Errors** | `NOT_FOUND` — invalid coupon id |

---

## Support — `/v1/platform/support`

Routes require **S**.

### GET `/support/tickets`

| **Query** | `status?`, `page?` |
| **Response `data`** | `{ items: Ticket[], total, page, limit }` |

**Ticket:**

```typescript
{
  id: string;
  orgId: string;
  submitterUserId: string;
  assignedOperatorId: string | null;
  subject: string;
  category: 'billing' | 'technical' | 'account' | 'other';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'waiting_customer' | 'resolved' | 'closed';
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}
```

### GET `/support/tickets/:id`

| **Response `data`** | Ticket + `messages[]` |

```typescript
messages: {
  id: string;
  authorType: 'customer' | 'operator';
  authorId: string;
  body: string;
  createdAt: string;
}[]
```

### POST `/support/tickets/:id/messages`

| **Body** | `{ body: string, operatorId: string }` — `operatorId` = logged-in operator |
| **Response `data`** | Created message |
| **Frontend** | Append to thread; set status to `waiting_customer` |

### PATCH `/support/tickets/:id/status`

| **Body** | `{ status: TicketStatus }` |
| **Response `data`** | Updated ticket |

### PATCH `/support/tickets/:id/assign`

| **Body** | `{ operatorId: string }` |
| **Response `data`** | Ticket with `assignedOperatorId` set |

---

## Admin ops — `/v1/platform`

### GET `/stats`

| **Role** | **S** |
| **Response `data`** | `{ orgCount, userCount, activeOrgs, ... }` system aggregates |
| **Frontend** | Dashboard secondary stats |

### GET `/audit-events`

| **Role** | **S** |
| **Query** | `operatorId?`, `targetOrgId?`, `action?`, `startDate?`, `endDate?`, `page?`, `limit?` |
| **Response `data`** | `{ items: AuditEvent[], total, page, limit }` |

```typescript
AuditEvent: {
  id: string;
  operatorId: string;
  operatorEmail?: string;
  action: string;           // e.g. "tenant.provision"
  targetOrgId?: string;
  resourceType?: string;
  resourceId?: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
}
```

### GET `/operators`

| **Role** | **A** |
| **Response `data`** | `Operator[]` — `{ id, email, firstName, lastName, role, status, lastLoginAt? }` |

### POST `/operators`

| **Role** | **A** |
| **Body** | `{ email, password, firstName, lastName, role?: 'platform_admin'|'platform_support' }` |
| **Response `data`** | Created operator (no password) |

### PATCH `/operators/:operatorId/status`

| **Role** | **A** |
| **Body** | `{ status: string }` — e.g. `"active"` \| `"suspended"` |
| **Response `data`** | Updated operator |

### POST `/agent-versions`

| **Role** | **A** |
| **Body** | `{ version: string, releaseNotes?: string }` |
| **Response `data`** | Published agent version record |
| **Frontend** | Agent release management page |

### POST `/reports/backfill-daily`

| **Role** | **A** |
| **Body** | `{ date? }` OR `{ startDate?, endDate? }` (max 14 days) OR `{ orgId? }` |
| **Response `data`** | `{ queued: number, message? }` |
| **Frontend** | Ops tool — show toast with job count |

---

## Compliance — `/v1/platform/compliance`

## Compliance — `/v1/platform/compliance`

All routes require **A** (`platform_admin`).

### GET `/compliance/deletion-requests`

| | |
|---|---|
| **Query** | `page?`, `limit?`, `status?` (`pending_approval`, `in_progress`, `completed`, `failed`, …) |
| **Response `data`** | `{ items, total, page, limit }` |
| **Frontend** | Deletion queue table on `/compliance/deletions` |

```typescript
{
  items: {
    jobId: string;
    orgId: string;
    orgName: string | null;
    orgSlug: string | null;
    orgIsActive: boolean | null;
    requestedByUserId: string;
    status: string;
    errorMessage: string | null;
    createdAt: string;
    updatedAt: string;
    completedAt: string | null;
  }[];
  total: number;
  page: number;
  limit: number;
}
```

### POST `/compliance/deletion-requests/:jobId/approve`

| **Role** | **A** |
| **Path** | `jobId` — compliance delete job id |
| **Body** | None |
| **Response `data`** | `{ status, message }` — saga started |
| **Frontend** | Approve button on GDPR deletion queue |

---

## Quick reference table

| Method | Path | Role |
|--------|------|------|
| POST | `/platform/auth/login` | — |
| POST | `/platform/auth/refresh` | — |
| POST | `/platform/auth/logout` | S |
| GET | `/platform/analytics` | S |
| GET | `/platform/tenants` | S |
| GET | `/platform/tenants/:orgId` | S |
| POST | `/platform/tenants` | A |
| PATCH | `/platform/tenants/:orgId/status` | A |
| PATCH | `/platform/tenants/:orgId/subscription` | A |
| PATCH | `/platform/tenants/:orgId/tenant` | A |
| GET | `/platform/features` | A |
| POST | `/platform/features` | A |
| GET | `/platform/plans` | A |
| POST | `/platform/plans` | A |
| PATCH | `/platform/plans/:planId` | A |
| PUT | `/platform/plans/:planId/features` | A |
| PUT | `/platform/plans/:planId/pricing` | A |
| POST | `/platform/plans/:planId/publish` | A |
| POST | `/platform/plans/:planId/offers` | A |
| PATCH | `/platform/offers/:offerId` | A |
| GET | `/platform/subscriptions` | A |
| POST | `/platform/tenants/:orgId/feature-overrides` | A |
| GET | `/platform/tenants/:orgId/feature-overrides` | A |
| DELETE | `/platform/tenants/:orgId/feature-overrides/:featureKey` | A |
| GET | `/platform/coupons` | A |
| POST | `/platform/coupons` | A |
| PATCH | `/platform/coupons/:id` | A |
| GET | `/platform/support/tickets` | S |
| GET | `/platform/support/tickets/:id` | S |
| POST | `/platform/support/tickets/:id/messages` | S |
| PATCH | `/platform/support/tickets/:id/status` | S |
| PATCH | `/platform/support/tickets/:id/assign` | S |
| GET | `/platform/stats` | S |
| GET | `/platform/audit-events` | S |
| GET | `/platform/operators` | A |
| POST | `/platform/operators` | A |
| PATCH | `/platform/operators/:operatorId/status` | A |
| POST | `/platform/agent-versions` | A |
| POST | `/platform/reports/backfill-daily` | A |
| GET | `/platform/compliance/deletion-requests` | A |
| POST | `/platform/compliance/deletion-requests/:jobId/approve` | A |

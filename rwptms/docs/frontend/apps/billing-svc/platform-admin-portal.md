# billing-svc — Company Admin Portal (Detailed Spec)

**Epic:** E2 Dashboard analytics, E4 Plan builder & monetization  
**User stories:** PA-E2-02, PA-E4-*  
**Phase:** 2 (after tenant provisioning works)

**Endpoint contracts:** [api-reference/platform-admin-api.md](../../api-reference/platform-admin-api.md) — Analytics, Plan builder, Coupons, Feature overrides sections  

**Cross-app payment UX handoff:** [07-PORTFOLIO-AND-PAYMENT-PAGES.md](../../07-PORTFOLIO-AND-PAYMENT-PAGES.md) (public site + customer portal + this admin plane)

---

## 1. Overview

`billing-svc` powers **all revenue UI** in the Taskio platform admin portal:

- SaaS analytics (MRR)
- Plan & feature catalog
- Stripe publish
- Cross-tenant subscriptions
- Coupons
- Per-tenant feature overrides

**Gateway controllers:** `PlatformPlanBuilderController`, `PlatformCouponsController`, `PlatformTenantsController`, analytics  
**Role:** `platform_admin` for writes; support can read analytics/tenants (403 on plan/coupon writes)

### Recommended Admin Dashboard IA (billing)

```text
Admin Dashboard
├── Organizations          → /platform/tenants
├── Users
├── Subscriptions          → /platform/subscriptions
├── Plans & Features       → /platform/plans, /features
├── Coupons / Offers       → /platform/coupons
├── Failed Payments        → subscriptions?status=past_due (workaround)
└── Revenue Analytics      → /platform/analytics
```

| Desired nav item | Ready now? | How |
|------------------|------------|-----|
| Organizations | Yes | `GET /platform/tenants`, detail includes subscription |
| Subscriptions | Yes | `GET /platform/subscriptions?status=` |
| Revenue Analytics | Yes | `GET /platform/analytics` (`mrr`, `byStatus`, …) |
| Payments (global ledger) | **No** | Use subscription `status` as payment health |
| Invoices (all orgs) | **No** | Customer invoices are org-scoped `GET /v1/billing/invoices` only |
| Failed Payments | **Proxy** | `GET /platform/subscriptions?status=past_due` (+ `unpaid`) |
| Refunds | **No** | Do not ship refund UI until backend exists |

### Tenant billing summary card

On `GET /platform/tenants/:orgId` (org + subscription + entitlements):

| UI label | Bind |
|----------|------|
| Organization | org name / slug |
| Plan | subscription plan slug (`team` display as Professional if desired) |
| Status | `active` / `past_due` / `canceled` / … |
| Users / seats | seats purchased / used |
| Next billing | `currentPeriodEnd` |
| Payment status | Derive: `active`→Paid, `past_due`→Failed, `canceled`→Canceled |
| MRR (est.) | seats × pricePerSeat (monthly) — platform `/analytics` for aggregate |

Staff override: `PATCH /platform/tenants/:orgId/subscription` `{ planSlug, seats, status? }`.

---

## 2. Files to create / update

```
admin-portal/src/
  api/billing-admin.ts           # plans, features, coupons, analytics
  pages/DashboardPage.tsx        # analytics widgets (partial)
  pages/plans/PlansListPage.tsx
  pages/plans/PlanEditorPage.tsx # include Subscribers tab
  pages/features/FeaturesPage.tsx
  pages/subscriptions/SubscriptionsPage.tsx
  pages/coupons/CouponsListPage.tsx
  pages/coupons/CouponDetailPage.tsx   # edit + redemptions
  components/plans/PlanSubscribersTab.tsx
  components/coupons/CouponRedemptionsTable.tsx
  components/plans/FeatureMatrix.tsx
  components/plans/PricingForm.tsx
  components/tenants/FeatureOverridesTab.tsx
  components/tenants/SubscriptionTab.tsx
```

---

## 3. Analytics (`GET /analytics`)

Used on **dashboard** — both admin and support can read.

```typescript
interface PlatformAnalytics {
  mrr: number;
  totalSubscriptions: number;
  byStatus: Record<string, number>;
  activeTenants: number;
  orgCount: number;
  userCount: number;
}
```

### MRR card

- Format as currency (USD default)
- Tooltip: "Monthly recurring revenue from active subscriptions"

### Status chart

Pie or bar: `active`, `trialing`, `past_due`, `canceled`

**Acceptance:** PA-E2-02

---

## 4. Feature catalog (`/features`)

### APIs

| Method | Path | Body |
|--------|------|------|
| GET | `/features` | — |
| POST | `/features` | `{ key, name, description?, category? }` |

### Feature row

| Column | Example |
|--------|---------|
| Key | `collab.meetings` |
| Name | Video meetings |
| Category | collaboration |

### Create modal

Validate key format: `lowercase.dot.segments` (e.g. `core.pm`)

**Acceptance:** PA-E4-01

---

## 5. Plans (`/plans`, `/plans/:planId`)

### APIs

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/plans` | List |
| POST | `/plans` | Create |
| PATCH | `/plans/:planId` | Update metadata |
| PUT | `/plans/:planId/features` | Feature matrix |
| PUT | `/plans/:planId/pricing` | Prices |
| POST | `/plans/:planId/publish` | Stripe sync |
| POST | `/plans/:planId/offers` | Plan-scoped offer |
| PATCH | `/offers/:offerId` | Edit offer |

### Plan list columns

| Column | Source |
|--------|--------|
| Name | `name` |
| Slug | `slug` |
| Subscribers | link → plan detail **Subscribers** tab (`GET /plans/:planId/subscribers`) |
| Published | badge if `stripeProductId` |
| Monthly price | from pricing |
| Actions | Edit · Publish |

### Plan editor layout

```
┌──────────────────────────────────────────────────────────┐
│ Plan: Team                              [Save] [Publish]   │
├────────────────────┬─────────────────────────────────────┤
│ General            │ Features (matrix)                    │
│ - name, slug       │ ☑ core.pm                           │
│ - description      │ ☑ collab.meetings  limit: [50]      │
│ - sort order       │ ☐ workspace.notion                  │
├────────────────────┼─────────────────────────────────────┤
│ Pricing            │ Offers                               │
│ Monthly: $12/seat  │ [+ Add offer]                        │
│ Yearly:  $120/seat │                                      │
├────────────────────┴─────────────────────────────────────┤
│ Subscribers (tab)                                          │
│ Filter: All · Active · Trialing · Paused · Canceled      │
│ ┌────────────┬────────┬───────┬───────┬─────────────────┐ │
│ │ Org        │ Status │ Seats │ MRR   │ Subscribed      │ │
│ │ Acme →     │ active │ 25    │ $400  │ 2026-01-15      │ │
│ └────────────┴────────┴───────┴───────┴─────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

### Plan subscribers tab (`GET /plans/:planId/subscribers`)

**When to load:** User opens plan editor or clicks subscriber count on plan list.

**API client:**

```typescript
import { listPlanSubscribers } from '../../api/billing-admin';

const data = await listPlanSubscribers(planId, page, 50, statusFilter);
// data.plan, data.items[], data.total
```

**Table columns**

| Column | Field | Notes |
|--------|-------|-------|
| Organization | `orgName` / `orgSlug` | Link to `/tenants/:orgId`; show slug as subtitle |
| Workspace status | `orgIsActive` | Badge: Active / Deactivated |
| Subscription | `status` | Colored badge |
| Seats | `seatsUsed` / `seatsPurchased` | e.g. `8 / 25` |
| Price/seat | `pricePerSeat` | USD |
| Billing email | `billingEmail` | |
| Subscribed | `subscribedAt` | Relative date |

**Filters:** status dropdown → pass `status` query (`active`, `trialing`, `paused`, `canceled`, …).

**Empty state:** “No organizations on this plan yet.”

**Acceptance:** PA-E4-02 (plan detail enrichment)

### PUT features body

```json
{
  "features": [
    { "featureKey": "core.pm", "enabled": true },
    { "featureKey": "collab.meetings", "enabled": true, "limitValue": 50 }
  ]
}
```

**Important:** Include `limitValue` input per feature row (numeric, optional).

### PUT pricing body

```json
{
  "monthlyPricePerSeat": 1200,
  "yearlyPricePerSeat": 12000,
  "currency": "usd"
}
```

(prices in cents — confirm with API/Swagger)

### Publish

```http
POST /plans/:planId/publish
```

Show loading → success with Stripe IDs or error message from Stripe.

**Acceptance:** PA-E4-02, PA-E4-03

---

## 6. Subscriptions (`/subscriptions`)

### API

```http
GET /subscriptions?page=1&limit=20&status=active
```

### Table

| Column | Notes |
|--------|-------|
| Organization | link to tenant |
| Plan | slug |
| Status | colored badge |
| Seats | used / limit |
| Renews | date |

Filter dropdown: All · Active · Trialing · Past due · Canceled

**Acceptance:** PA-E4-04

---

## 7. Tenant subscription tab

On `/tenants/:orgId` → Subscription tab:

```http
PATCH /tenants/:orgId/subscription
{
  "planSlug": "business",
  "seats": 25,
  "billingInterval": "yearly"
}
```

Form pre-filled from `GET /tenants/:orgId`.

**Acceptance:** PA-E3-05

---

## 8. Feature overrides (tenant tab)

### APIs

```http
GET    /tenants/:orgId/feature-overrides
POST   /tenants/:orgId/feature-overrides
DELETE /tenants/:orgId/feature-overrides/:featureKey
```

### POST body

```json
{
  "featureKey": "collab.meetings",
  "enabled": true,
  "limitValue": 100
}
```

### UI

| Column | |
|--------|--|
| Feature key | |
| Enabled | toggle |
| Limit | number input |
| Actions | Delete |

**Acceptance:** PA-E4-05

---

## 9. Coupons (`/coupons`)

### APIs

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/coupons?page&limit&planId` | List |
| GET | `/coupons/:id` | Single coupon (edit screen) |
| POST | `/coupons` | Create |
| PATCH | `/coupons/:id` | Update |
| GET | `/coupons/:id/orgs?page&limit` | Orgs that redeemed coupon |

**API client** (`admin-portal/src/api/billing-admin.ts`):

```typescript
listCoupons(page)
getCoupon(id)
createCoupon(body)
updateCoupon(id, body)
listCouponOrgs(id, page, limit)
```

### List page (`/coupons`)

**Table columns**

| Column | Field |
|--------|-------|
| Code | `couponCode` |
| Name | `name` |
| Plan | `plan.name` or `plan.slug` |
| Discount | `discountPercent` % |
| Redemptions | `redemptionsUsed` / `maxRedemptions` |
| Valid until | `validUntil` |
| Active | `isActive` badge |
| Actions | **View** → detail |

Row click or **View** navigates to `/coupons/:id`.

### Coupon detail / edit page (`/coupons/:id`)

**Load on mount:**

```typescript
const [coupon, orgs] = await Promise.all([
  getCoupon(id),
  listCouponOrgs(id, 1, 50),
]);
```

**Layout**

```
┌─────────────────────────────────────────────────────────────┐
│ Coupon: LAUNCH20                    [Save] [Deactivate]      │
├──────────────────────────────┬──────────────────────────────┤
│ Details (form)               │ Redemptions                  │
│ Code: LAUNCH20 (read-only)   │ Used: 3 / 100                │
│ Name: [Launch 20% off    ]   │ ┌──────────┬────────┬───────┐ │
│ Discount %: [20.00       ]   │ │ Org      │ Plan   │ Since │ │
│ Duration (mo): [3        ]   │ │ Acme →   │ business│ ...  │ │
│ Valid from: [date        ]   │ └──────────┴────────┴───────┘ │
│ Valid until: [date       ]   │ Pagination if total > limit  │
│ Max redemptions: [100    ]   │                              │
│ ☑ Active  ☑ Public           │                              │
│ Plan: Business (read-only)   │                              │
└──────────────────────────────┴──────────────────────────────┘
```

**Read-only fields:** `couponCode`, `planId` / plan name (cannot change after create).

**Save (PATCH):**

```typescript
await updateCoupon(id, {
  name,
  discountPercent,
  durationMonths,
  validFrom: validFrom?.toISOString(),
  validUntil: validUntil?.toISOString(),
  maxRedemptions,
  isActive,
  isPublic,
});
```

**Deactivate:** `updateCoupon(id, { isActive: false })` — confirm modal first.

**Redemptions panel**

- Call `listCouponOrgs(id, page, limit)` on tab focus or paginate
- Link each `orgId` → `/tenants/:orgId`
- Show `orgName` with fallback to `orgSlug` or `orgId` slice
- Empty: “No redemptions yet” (coupon exists but no org applied it at checkout)

**Errors**

| Code | UI |
|------|-----|
| `CONFLICT` (409) on create | “Coupon code already exists” inline on code field |
| `NOT_FOUND` | Redirect to list + toast |
| `VALIDATION_ERROR` | Show `error.details` per field |

### Create body

```json
{
  "couponCode": "LAUNCH20",
  "name": "Launch 20% off",
  "discountPercent": "20.00",
  "durationMonths": 3,
  "validFrom": "2026-01-01T00:00:00.000Z",
  "validUntil": "2026-12-31T23:59:59.000Z",
  "maxRedemptions": 100,
  "planId": "uuid",
  "isPublic": true
}
```

Plan dropdown: load options from `GET /plans`.

**Acceptance:** PA-E4-06

> Customers validate codes via workspace `POST /v1/billing/offers/validate` — not admin portal.

---

## 10. Standard feature keys (reference)

| Key | Product area |
|-----|--------------|
| `core.pm` | Projects & tasks |
| `core.chat` | Channels |
| `pm.scrum` | Sprints |
| `hr.attendance` | Check-in |
| `monitor.agent` | Desktop agent |
| `monitor.screenshots` | Screenshots |
| `reports.productivity` | Reports |
| `collab.meetings` | Meetings |
| `workspace.notion` | Wiki |
| `security.sso` | Enterprise SSO |

---

## 11. Failed Payments page (workaround)

Until a dedicated failed-payments / refunds API exists:

1. Route: `/failed-payments` (or Subscriptions with default filter)
2. Data: `GET /v1/platform/subscriptions?status=past_due` (also offer `unpaid`)
3. Columns: org name/id, plan, seats, status, updated/period end, link → `/tenants/:orgId`
4. Actions: open tenant → adjust subscription / contact customer — **no refund button**
5. Optional: badge count on nav from `analytics.byStatus.past_due`

---

## 12. Checklist

- [ ] Analytics on dashboard (MRR + status breakdown)
- [ ] Feature catalog list + create
- [ ] Plan list + editor with feature matrix + `limitValue`
- [ ] Plan **Subscribers** tab (`listPlanSubscribers`)
- [ ] Pricing form + publish to Stripe
- [ ] Subscriptions table with status filters
- [ ] **Failed Payments** view (`past_due` / `unpaid`)
- [ ] Tenant detail billing summary card (plan, status, payment health)
- [ ] Tenant subscription PATCH form
- [ ] Feature overrides tab with limit
- [ ] Coupons list + **detail/edit page** + redemptions panel
- [ ] Hide mutating routes from `platform_support`
- [ ] Do **not** ship Refunds / global Invoices until APIs exist

---

## 13. Related docs

- [07-PORTFOLIO-AND-PAYMENT-PAGES.md](../../07-PORTFOLIO-AND-PAYMENT-PAGES.md) — full payment surfaces handoff
- [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](../../03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md) Phase 2
- [api/32-billing-frontend-integration.md](../../../api/32-billing-frontend-integration.md) (customer checkout — reference only)
- [apps/billing-svc/customer-portal.md](./customer-portal.md) (org Settings → Billing)

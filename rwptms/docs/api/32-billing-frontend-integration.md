# Billing & Subscription — Frontend Integration Guide

This document covers how the frontend (React web portal and Flutter mobile) integrates with the billing system added in the SaaS conversion.

---

## 1. JWT Claims (Already in Token)

After login/refresh, the access token now carries:

```typescript
interface AccessPayload {
  sub: string;             // userId
  org: string;             // orgId
  role: UserRole;
  orgPlan: string;         // e.g. "free" | "team" | "business" | "enterprise"
  subscriptionStatus: string; // "trialing" | "active" | "past_due" | "canceled" | "unpaid"
  entitlements: string[];  // ["core.pm", "core.chat", "hr.attendance", ...]
  jti: string;
  iat: number;
  exp: number;
}
```

Decode the JWT on the client to read plan and entitlements **without an extra API call**. Use `entitlements.includes('monitor.screenshots')` to show/hide features.

---

## 2. Pricing Page

**Endpoint:** `GET /v1/billing/plans` — public, no auth required.

**Response:**

```typescript
interface Plan {
  id: string;
  slug: 'free' | 'team' | 'business' | 'enterprise';
  name: string;
  tagline: string;
  maxUsers: number | null;
  trialDays: number;
  pricing: {
    interval: 'monthly' | 'annual';
    pricePerSeat: string;   // e.g. "8.00"
    currency: string;       // "usd"
  }[];
  features: {
    key: string;
    name: string;
    category: string;
    enabled: boolean;
    limitValue: number | null;
  }[];
  offers: {
    id: string;
    name: string;
    offerType: string;
    discountPercent: string | null;
    couponCode: string | null;
    durationMonths: number | null;
    validUntil: string | null;
  }[];
}
```

Display plans in a pricing table sorted by `sortOrder`. Show public offers as banners (e.g. "LAUNCH20: 20% off first 3 months").

---

## 3. Coupon Code Validation

**Endpoint:** `POST /v1/billing/offers/validate` — public, no auth required.

**Request:**

```json
{ "couponCode": "LAUNCH20", "planSlug": "team" }
```

**Response:**

```json
{
  "valid": true,
  "offer": {
    "id": "...",
    "name": "Launch Promo",
    "offerType": "percent_off",
    "discountPercent": "20.00",
    "durationMonths": 3
  }
}
```

Show a discount preview in the checkout form when `valid: true`.

---

## 4. Checkout Flow (Stripe Hosted Checkout)

**PCI:** Do not collect card data in the SPA. Backend creates a Stripe Checkout Session; frontend redirects to the hosted URL.

**Endpoint:** `POST /v1/billing/checkout` — requires `org_admin`.

**Request:**

```json
{
  "planSlug": "team",
  "seats": 10,
  "interval": "monthly",
  "couponCode": "LAUNCH20"
}
```

Use API slug `team` for the marketing label **Professional**. Do not send `successUrl` / `cancelUrl` — the gateway sets them from `PUBLIC_APP_URL` to `/billing/success` and `/billing/cancel`.

**Response envelope:**

```json
{
  "success": true,
  "data": { "url": "https://checkout.stripe.com/c/pay/cs_…" }
}
```

```typescript
const { data } = await api.post('/v1/billing/checkout', { planSlug: 'team', seats: 10, interval: 'monthly' });
window.location.href = data.data.url;
```

After payment, Stripe redirects to `{PUBLIC_APP_URL}/billing/success`. On that page: `POST /v1/auth/refresh`, re-decode JWT (`orgPlan`, `subscriptionStatus`, `entitlements`), then go to dashboard or Billing settings.

**Full UX handoff (portfolio + portal):** [frontend/07-PORTFOLIO-AND-PAYMENT-PAGES.md](../frontend/07-PORTFOLIO-AND-PAYMENT-PAGES.md)

---

## 5. Current Subscription

**Endpoint:** `GET /v1/billing/subscription` — requires org_admin.

**Response** (OrgEntitlements shape):

```typescript
interface OrgEntitlements {
  orgId: string;
  planSlug: string;
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'unpaid';
  features: { key: string; enabled: boolean; limitValue: number | null }[];
  maxUsers: number | null;
  seatsPurchased: number;
  seatsUsed: number;
  billingInterval: 'monthly' | 'annual';
  pricePerSeat: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
}
```

Show on a "Billing" settings page: plan name, renewal date, seat usage (`seatsUsed / seatsPurchased`), monthly cost estimate (`seatsUsed × pricePerSeat`).

---

## 6. Stripe Customer Portal (card / cancel)

**Endpoint:** `POST /v1/billing/portal` — requires `org_admin`.

**Request:**

```json
{ "returnUrl": "https://acme.taskio.digital/admin/settings/billing" }
```

**Response envelope:**

```json
{
  "success": true,
  "data": { "url": "https://billing.stripe.com/p/session/…" }
}
```

Full-page redirect to `data.url`. Use for update payment method, Stripe-side invoices, and cancel. On return: refresh JWT. Prefer `POST /v1/billing/checkout` for plan/seat upgrades (our Checkout path) and `POST /v1/billing/downgrade` for end-of-period downgrades.

---

## 7. Org Usage (seats, projects, storage, meters)

**Endpoint:** `GET /v1/billing/usage` — requires `org_admin`.

**Response `data`:**

```typescript
{
  seats: { used: 8, purchased?: 10, limit?: number | null, available?: boolean };
  projects: { used: number; limit: number | null; available?: boolean };
  storage: { usedBytes: number; limitGb: number | null; available: boolean };
  features: Record<string, { used: number; limit: number | null; unit?: string; period?: string }>;
  plan: { slug: string; name: string; status: string; trialEndsAt: string | null; currentPeriodStart: string | null; currentPeriodEnd: string | null };
  periodStart: string;
  periodEnd: string;
}
```

Show progress bars (e.g. seats `used / purchased`). When `available: false` or limit hit, prompt Checkout for more seats / upgrade.

---

## 8. Feature Gating (Frontend)

Read `entitlements` from the JWT payload to gate UI elements:

```typescript
const canUseAgent = entitlements.includes('monitor.agent');
const canUseReports = entitlements.includes('reports.productivity');
const canUseVoice = entitlements.includes('collab.voice');
const canUseMeetings = entitlements.includes('collab.meetings');
const canUseNotion = entitlements.includes('workspace.notion');
const canUseWebhooks = entitlements.includes('integrations.webhooks');
```

When a feature is blocked, show a consistent upgrade prompt:

```tsx
<UpgradePrompt
  feature="Desktop Agent"
  requiredPlan="Business"
  upgradeUrl="/billing/checkout?plan=business"
/>
```

API calls to blocked routes return:

```json
{
  "success": false,
  "error": {
    "code": "FEATURE_NOT_AVAILABLE",
    "message": "Your current plan does not include \"monitor.agent\".",
    "feature": "monitor.agent",
    "upgradeUrl": "https://portal.taskio.digital/billing/upgrade"
  }
}
```

---

## 9. Subscription Status Banner

Check `subscriptionStatus` from JWT:

| Status | UI Action |
|--------|-----------|
| `trialing` | Show trial countdown: "Trial ends in N days — upgrade to keep access" |
| `active` | No banner |
| `past_due` | Red banner: "Payment failed — update billing to restore access" → `/billing/portal` |
| `canceled` | Orange banner: "Subscription canceled — resubscribe to restore access" → `/billing/checkout` |
| `unpaid` | Red banner with read-only mode indicator |

---

## 10. Workspace URL After Signup

On successful registration, the API returns:

```json
{
  "orgId": "...",
  "slug": "str",
  "workspaceUrl": "https://str.taskio.digital"
}
```

Redirect the browser to `workspaceUrl`. No DNS purchase needed — the wildcard record covers it.

---

## 11. Plan Builder (Taskio staff only — not workspace SPA)

Plan Builder is **not** part of the customer workspace portal. Taskio staff manage plans in the **admin portal** via `/v1/platform/*`:

| Action | Endpoint |
|--------|----------|
| List all features | `GET /v1/platform/features` |
| Create feature | `POST /v1/platform/features` |
| List all plans | `GET /v1/platform/plans` |
| Create plan | `POST /v1/platform/plans` |
| Update plan | `PATCH /v1/platform/plans/:planId` |
| Set features | `PUT /v1/platform/plans/:planId/features` |
| Set pricing | `PUT /v1/platform/plans/:planId/pricing` |
| Publish to Stripe | `POST /v1/platform/plans/:planId/publish` |
| List all subscriptions | `GET /v1/platform/subscriptions` |
| Override org subscription | `PATCH /v1/platform/tenants/:orgId/subscription` |

See [33-taskio-admin-portal.md](./33-taskio-admin-portal.md) and [34-admin-portal-frontend-plan.md](./34-admin-portal-frontend-plan.md).

> Deprecated: `/v1/super-admin/*` still responds with `Deprecation: true` for one release — do not use in new frontend code.

---

## 12. Refresh Token After Plan Change

The access token is a signed JWT with a fixed expiry. Entitlements in the token do **not** update automatically when a subscription changes — the backend invalidates its in-memory entitlement cache within seconds, but the token itself still carries the old claims until it is refreshed.

**When to trigger a refresh:**

| Trigger | Frontend action |
|---------|----------------|
| Stripe checkout `successUrl` redirect | Call `/v1/auth/refresh` immediately on page load |
| Super-admin plan override | Show a "Your plan was updated — refresh session" toast with a CTA |
| Customer Portal `returnUrl` redirect | Call `/v1/auth/refresh` on page load |
| `past_due` → `active` payment retry | Refresh on next login or manually via a "Restore Access" button |

**How to refresh:**

```typescript
// Use the refresh token stored in httpOnly cookie / secure storage
const res = await fetch('/v1/auth/refresh', {
  method: 'POST',
  credentials: 'include',   // sends httpOnly refresh token cookie
});
const { data } = await res.json();
// Store data.access_token and update app-level auth context
```

After refresh, re-decode the new JWT to get updated `entitlements` and `orgPlan` claims — feature gates will immediately reflect the new plan.

---

## 13. TypeScript Types

```typescript
// Feature keys (mirrors backend FeatureKey enum)
export const FEATURE_KEYS = {
  CORE_PM: 'core.pm',
  CORE_CHAT: 'core.chat',
  CORE_MOBILE: 'core.mobile',
  PM_SCRUM: 'pm.scrum',
  PM_EPICS: 'pm.epics',
  HR_ATTENDANCE: 'hr.attendance',
  HR_LEAVE: 'hr.leave',
  HR_SHIFTS: 'hr.shifts',
  HR_DISPUTES: 'hr.disputes',
  MONITOR_AGENT: 'monitor.agent',
  MONITOR_SCREENSHOTS: 'monitor.screenshots',
  REPORTS_PRODUCTIVITY: 'reports.productivity',
  REPORTS_EXPORTS: 'reports.exports',
  COLLAB_VOICE: 'collab.voice',
  COLLAB_MEETINGS: 'collab.meetings',
  WORKSPACE_NOTION: 'workspace.notion',
  SECURITY_MFA: 'security.mfa',
  SECURITY_SSO: 'security.sso',
  SECURITY_AUDIT: 'security.audit',
  INTEGRATIONS_WEBHOOKS: 'integrations.webhooks',
} as const;

export type FeatureKey = typeof FEATURE_KEYS[keyof typeof FEATURE_KEYS];

export function hasFeature(entitlements: string[], key: FeatureKey): boolean {
  return entitlements.includes(key);
}
```

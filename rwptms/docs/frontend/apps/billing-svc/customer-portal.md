# billing-svc — Customer SaaS Portal

**Gateway:** `/v1/billing`  
**Role:** `org_admin` for paid actions; public for pricing  
**Owner:** Organization / tenant (`orgId`) — not the individual user  
**PCI:** Never collect cards in-app — use Stripe Checkout + Customer Portal URLs from the API.

**Master handoff (portfolio pricing + portal billing + Stripe redirect flow):**  
[07-PORTFOLIO-AND-PAYMENT-PAGES.md](../../07-PORTFOLIO-AND-PAYMENT-PAGES.md)

**Plan label:** UI **Professional** → API slug `team`.

---

## 1. Pages

| Route | Auth | APIs |
|-------|------|------|
| `/pricing` | Public | `GET /billing/plans` |
| `/signup` | Public | register (+ optional post-signup checkout) |
| `/admin/settings/billing` | org_admin | subscription, usage, invoices, portal, checkout |
| `/billing/success` | org_admin | Stripe return → refresh JWT |
| `/billing/cancel` | org_admin | Stripe cancel URL |

### Settings nav placement

```text
Organization Settings
├── General
├── Members
├── Roles & Permissions
├── Billing & Subscription   ← this page
├── Integrations
├── Security
└── Audit Logs
```

---

## 2. API reference

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/billing/plans` | Public | Plan cards |
| POST | `/billing/offers/validate` | Public | Coupon validation |
| GET | `/billing/subscription` | org_admin | Current plan, renewal, entitlements |
| GET | `/billing/usage` | org_admin | Seats, projects, storage, metered features |
| GET | `/billing/invoices` | org_admin | Invoice history |
| POST | `/billing/checkout` | org_admin | Stripe Checkout session (upgrade / seats) |
| POST | `/billing/portal` | org_admin | Stripe Customer Portal (card / cancel) |
| POST | `/billing/downgrade` | org_admin | Schedule downgrade at period end |

**Plan slug mapping for UI copy:** Free=`free`, Professional=`team`, Business=`business`, Enterprise=`enterprise` (Contact Sales).

---

## 3. Checkout flow

```typescript
async function startCheckout(planSlug: string, seats: number, interval: 'monthly' | 'annual' = 'monthly') {
  const { data } = await api.post('/billing/checkout', {
    planSlug,           // use API slug: "team" not "professional"
    seats,
    interval,
    couponCode: coupon || undefined,
  });
  window.location.href = data.data.url;
}
```

Gateway sets success/cancel URLs from `PUBLIC_APP_URL` (`/billing/success`, `/billing/cancel`).

On `/billing/success`:

1. `POST /auth/refresh`
2. Re-decode JWT `orgPlan`, `subscriptionStatus`, `entitlements`
3. Redirect to `/admin/dashboard` or `/admin/settings/billing`

---

## 4. Billing settings UI (required layout)

Build **four sections** on `/admin/settings/billing`.

### 4.1 Current Plan

**Source:** `GET /billing/subscription`

| UI | Field |
|----|-------|
| Plan title | Map `planSlug` (`team` → “Professional”) |
| Status badge | `status` (`active`, `past_due`, …) |
| Price line | `pricePerSeat` × seats / `billingInterval` |
| Next billing date | `currentPeriodEnd` |
| Active users | `seatsUsed` / `seatsPurchased` |
| Trial end | `trialEndsAt` (if present) |

Actions:

- **[Upgrade Plan]** → plan picker → Checkout  
- **[Manage Subscription]** → `POST /billing/portal`

### 4.2 Usage

**Source:** `GET /billing/usage`

| Meter | Bind |
|-------|------|
| Users | `seats` |
| Projects | `projects` (`limit: null` → Unlimited) |
| Storage | `storage.usedBytes` / `storage.limitGb` |
| Screenshots | `features['monitor.screenshots']` |
| Meetings / recording | `features['collab.meetings']` |

At limit: open Upgrade / Checkout (handle `SEAT_LIMIT_REACHED`, `PROJECT_LIMIT_REACHED`, `STORAGE_LIMIT_REACHED`).

### 4.3 Payment Method

Do **not** collect card data in-app.

**[Update Payment Method]** → `POST /billing/portal` `{ returnUrl: currentBillingUrl }` → Stripe-hosted portal (card brand / last4 live there).

### 4.4 Invoices

**Source:** `GET /billing/invoices`

| Column | Field |
|--------|-------|
| Invoice # | `number` |
| Period / date | `created` / period start–end |
| Amount | `amountPaid` / `amountDue` (cents) |
| Status | `status` |
| Download | `pdfUrl` or `hostedUrl` |

---

## 5. Status banners (payment failure)

Read `subscriptionStatus` from JWT (and/or subscription API).

| Status | Banner | Primary CTA |
|--------|--------|-------------|
| `past_due` | “Payment failed — update your payment method.” Writes return `SUBSCRIPTION_READ_ONLY`. | Portal |
| `canceled` / `unpaid` | “Subscription inactive.” | Checkout (reactivate) |
| `trialing` | Optional “Trial ends {trialEndsAt}” | Upgrade |
| `active` | No warning | — |

Never tell users their data will be deleted. Existing data stays readable on `past_due`.

---

## 6. Upgrade / downgrade

| Action | API | UX note |
|--------|-----|---------|
| Upgrade / more seats | `POST /checkout` | Stripe shows final amount — no backend proration preview |
| Downgrade | `POST /downgrade` `{ planSlug }` | Effective at `currentPeriodEnd` |
| Enterprise | — | Contact Sales only |

---

## 7. Entitlements display

Show active features from JWT `entitlements[]` and/or `subscription.features` so admins see what they pay for. Gate product UI with `entitlements.includes('monitor.agent')` etc.

---

## 8. Manager / employee

**No billing UI** — hide Billing routes from non-`org_admin`. Return 403 if URL guessed. Still show a read-only org-wide `past_due` banner if product policy requires it (actions remain admin-only).

---

## 9. Checklist

- [ ] Public pricing page (`GET /plans`) with Professional → `team` mapping  
- [ ] Free signup without card  
- [ ] Post-signup optional Choose Plan → Checkout  
- [ ] Settings → Billing: Current Plan / Usage / Payment Method / Invoices  
- [ ] Checkout redirect + success refresh  
- [ ] Stripe portal button  
- [ ] Coupon field (`/offers/validate`)  
- [ ] `past_due` / `SUBSCRIPTION_READ_ONLY` banners  
- [ ] Upgrade CTAs on `FEATURE_NOT_AVAILABLE` / seat limits  

**Deep dive:** [api/32-billing-frontend-integration.md](../../../api/32-billing-frontend-integration.md) · [07-PORTFOLIO-AND-PAYMENT-PAGES.md](../../07-PORTFOLIO-AND-PAYMENT-PAGES.md)

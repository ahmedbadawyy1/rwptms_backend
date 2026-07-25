# Billing, Portfolio & Stripe Payments — Frontend Handoff

**Audience:** Frontend engineers building the public site and customer portal  
**Owner of billing:** Organization / tenant (`orgId`) — never the individual user  
**PCI rule:** Never collect card numbers in your UI. Stripe hosts all payment forms.

| App | Audience | Typical URL | API plane |
|-----|----------|-------------|-----------|
| **Portfolio / marketing** | Anonymous visitors | `https://taskio.digital` | Public `GET /v1/billing/plans` + auth register |
| **Customer workspace portal** | Org admins & members | `https://{slug}.taskio.digital` | `/v1/billing/*` (workspace JWT, `org_admin` for pay) |
| **Platform admin** | Taskio staff | `https://admin.taskio.digital` | `/v1/platform/*` (separate handoff) |

**Companion docs**

| Doc | Use |
|-----|-----|
| [apps/billing-svc/customer-portal.md](./apps/billing-svc/customer-portal.md) | Portal routes & billing settings UI |
| [api/32-billing-frontend-integration.md](../api/32-billing-frontend-integration.md) | Request/response examples |
| [api-reference/billing-svc.md](./api-reference/billing-svc.md) | Full contract shapes |
| [05-API-REQUEST-RESPONSE-GUIDE.md](./05-API-REQUEST-RESPONSE-GUIDE.md) | Envelope `{ success, data, … }` |

All paths below are under the gateway, versioned as `/v1/...`. Envelope: `{ success: true, data: … }`.

---

## 1. How Stripe payments work (read this first)

Frontend never talks to Stripe directly for Checkout or Portal. You call our API; we create a Stripe session; you redirect the browser to the returned URL.

```text
┌──────────────┐     POST /v1/billing/checkout      ┌──────────┐
│ Customer SPA │ ─────────────────────────────────► │ Gateway  │
│ (org_admin)  │ ◄───────────────────────────────── │ billing  │
└──────┬───────┘     { data: { url: "https://…"} }  └────┬─────┘
       │                                                  │
       │  window.location = data.url                      │ Stripe API
       ▼                                                  ▼
┌─────────────────────┐                          ┌─────────────────┐
│ checkout.stripe.com │  user pays with card     │ Stripe          │
│ (or billing portal) │ ───────────────────────► │ webhooks → us   │
└──────────┬──────────┘                          └────────┬────────┘
           │ success_url / cancel_url                     │
           ▼                                              ▼
   /billing/success  ──►  POST /v1/auth/refresh  ──►  JWT has new orgPlan
```

| Step | Who | What |
|------|-----|------|
| 1 | FE | `POST /v1/billing/checkout` with `planSlug`, `seats`, `interval` |
| 2 | BE | Creates Stripe Checkout Session; returns `{ url }` |
| 3 | FE | Full-page redirect: `window.location.href = data.url` |
| 4 | User | Pays on Stripe-hosted page (PCI compliant) |
| 5 | Stripe | Hits our webhook → subscription becomes `active` |
| 6 | FE | User lands on `/billing/success` → **refresh JWT** → dashboard |

**Do not** embed Stripe.js Payment Element unless product later asks for it. Current product = **Hosted Checkout** + **Customer Portal**.

### Two Stripe surfaces

| Surface | API | When to use |
|---------|-----|-------------|
| **Checkout** | `POST /v1/billing/checkout` | Upgrade Free → paid, change plan/seats, reactivate |
| **Customer Portal** | `POST /v1/billing/portal` | Update card, view invoices in Stripe, cancel |

Success / cancel URLs for Checkout are set by the **backend** from `PUBLIC_APP_URL`:

- Success → `{PUBLIC_APP_URL}/billing/success`
- Cancel → `{PUBLIC_APP_URL}/billing/cancel`

You only implement those routes in the portal SPA.

---

## 2. Plan catalog (portfolio + portal)

### Marketing label ↔ API slug

| UI label | API `planSlug` | In public catalog? | CTA |
|----------|----------------|--------------------|-----|
| Free | `free` | Yes | Start Free (no card) |
| **Professional** | `team` | Yes | Choose Plan → Checkout |
| Business | `business` | Yes | Choose Plan → Checkout |
| Enterprise | `enterprise` | No (`isPublic: false`) | Contact Sales |

Always send **`team`** / **`business`** / **`free`** in API bodies. Show “Professional” only in copy.

### Fetch catalog (public)

```http
GET /v1/billing/plans
```

No auth. Response `data` is `Plan[]`.

```typescript
interface Plan {
  id: string;
  slug: 'free' | 'team' | 'business' | 'enterprise';
  name: string;                 // API may say "Team" — display "Professional" for team
  tagline: string;
  maxUsers: number | null;      // null = unlimited
  maxProjects?: number | null;
  trialDays: number;            // public paid plans currently 0
  minSeats?: number;
  sortOrder: number;
  pricing: Array<{
    interval: 'monthly' | 'annual';
    pricePerSeat: string;       // e.g. "8.00"
    currency: string;           // "usd"
    stripePriceId?: string | null;
  }>;
  features: Array<{
    key: string;
    name: string;
    category: string;
    enabled: boolean;
    limitValue: number | null;
  }>;
  offers?: Array<{ /* public coupons */ }>;
}
```

Optional coupon check:

```http
POST /v1/billing/offers/validate
{ "couponCode": "LAUNCH20", "planSlug": "team" }
```

Returns `{ valid, offer }` — invalid codes return `valid: false` (not an HTTP error).

---

## 3. Portfolio (public pricing & signup)

**Pages:** `/pricing`, `/signup`  
**Auth:** none for pricing; register is public.

### Pricing page

1. Load plans with `GET /v1/billing/plans`.
2. Monthly / Yearly toggle → pick matching `pricing.interval`.
3. Bind price from `pricePerSeat`.
4. Four cards: Free · Professional (`team`) · Business · Enterprise (static Contact Sales if not in API).

| Button | Action |
|--------|--------|
| **Start Free** | → `/signup` (or register). No Stripe. |
| **Choose Plan** (Professional / Business) | → `/signup?plan=team` or `?plan=business`. After login as `org_admin`, call Checkout. |
| **Contact Sales** | Mailto / form — never Checkout. |

Deep link example: `https://taskio.digital/pricing?plan=team&interval=annual`.

### Signup (ready today)

```http
POST /v1/auth/register
```

```json
{
  "orgName": "Acme Inc.",
  "email": "admin@acme.com",
  "password": "…",
  "firstName": "Ada",
  "lastName": "Lovelace",
  "timezone": "America/New_York"
}
```

**No `planSlug` in body.** Backend creates the org on **Free** automatically. No credit card.

Recommended flow:

```text
Register (Free, no card)
    → optional "Choose your plan" screen
        → Continue on Free → dashboard
        → Professional / Business → POST /billing/checkout → Stripe
        → Enterprise → Contact Sales
```

Store `?plan=team` from the pricing CTA through signup so Checkout can open once the user is authenticated as `org_admin`.

---

## 4. Customer portal — Settings → Billing

**Route suggestion:** `/admin/settings/billing`  
**Role:** `org_admin` only (hide from managers/employees; API returns 403 if guessed).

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

### APIs

| UI block | Method | Path | Auth |
|----------|--------|------|------|
| Current plan | GET | `/v1/billing/subscription` | org_admin |
| Usage meters | GET | `/v1/billing/usage` | org_admin |
| Invoices | GET | `/v1/billing/invoices` | org_admin |
| Upgrade / seats | POST | `/v1/billing/checkout` | org_admin |
| Card / cancel | POST | `/v1/billing/portal` | org_admin |
| Downgrade EOB | POST | `/v1/billing/downgrade` | org_admin |

### 4.1 Start Checkout (upgrade / pay)

```typescript
async function startCheckout(
  planSlug: 'team' | 'business',
  seats: number,
  interval: 'monthly' | 'annual',
  couponCode?: string,
) {
  const res = await api.post('/v1/billing/checkout', {
    planSlug,   // "team" for Professional — never "professional"
    seats,
    interval,
    couponCode: couponCode || undefined,
  });
  // Envelope: { success: true, data: { url: "https://checkout.stripe.com/..." } }
  window.location.href = res.data.data.url;
}
```

**Rules**

- Only `org_admin`.
- Do not send `successUrl` / `cancelUrl` — gateway sets them.
- Do not invent a “amount due today” screen — Stripe Checkout shows the real total (no proration preview API yet).
- Respect `minSeats` from the plan catalog.

### 4.2 Return from Stripe Checkout

Implement:

| Route | Behavior |
|-------|----------|
| `/billing/success` | Call `POST /v1/auth/refresh` → re-decode JWT (`orgPlan`, `subscriptionStatus`, `entitlements`) → redirect to dashboard or Billing settings |
| `/billing/cancel` | Soft message “Checkout canceled” → back to Billing / Choose Plan |

Webhook activation can lag a second or two. If claims still look like Free after refresh, retry refresh once after ~2s or poll `GET /v1/billing/subscription`.

### 4.3 Customer Portal (update card / cancel)

```typescript
async function openBillingPortal() {
  const res = await api.post('/v1/billing/portal', {
    returnUrl: window.location.origin + '/admin/settings/billing',
  });
  window.location.href = res.data.data.url; // https://billing.stripe.com/...
}
```

Use for **Update Payment Method**, manage subscription, cancel. No in-app card form.

On return from portal: refresh JWT the same way as Checkout success.

### 4.4 Current Plan UI

From `GET /v1/billing/subscription` (`data`):

| Display | Field |
|---------|-------|
| Plan name | Map `planSlug` (`team` → Professional) |
| Status | `status` |
| Price | `$ {pricePerSeat} × seats / {billingInterval}` |
| Next billing | `currentPeriodEnd` (during trial = trial end if no Stripe period yet) |
| Period start | `currentPeriodStart` |
| Trial end | `trialEndsAt` when `status === 'trialing'` (or plan `trialDays` > 0) |
| Seats | `seatsUsed / seatsPurchased` |

Buttons: **Upgrade Plan** → Checkout · **Manage Subscription** → Portal.

### 4.5 Usage UI

From `GET /v1/billing/usage` (`data`):

```typescript
interface OrgUsage {
  seats: { used: number; purchased?: number; limit?: number | null; available?: boolean };
  projects: { used: number; limit: number | null; available?: boolean };
  storage: { usedBytes: number; limitGb: number | null; available: boolean };
  features: Record<string, { used: number; limit: number | null; unit?: string }>;
  plan: {
    slug: string;
    name: string;
    status: string;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
  };
  periodStart: string; // metering window start (UTC)
  periodEnd: string;   // metering window end (UTC)
}
```

| Meter | Bind |
|-------|------|
| Users | `seats` |
| Projects | `projects` (`limit: null` → Unlimited) |
| Storage | `storage.usedBytes` → GB; `storage.limitGb` |
| Screenshots | `features['monitor.screenshots']` |
| Meetings | `features['collab.meetings']` |

At limit → Upgrade / Checkout. Handle `SEAT_LIMIT_REACHED`, `PROJECT_LIMIT_REACHED`, `STORAGE_LIMIT_REACHED`, `FEATURE_NOT_AVAILABLE`.

### 4.6 Invoices

`GET /v1/billing/invoices` — columns: `number`, date/period, `amountPaid`/`amountDue` (cents), `status`, download via `pdfUrl` or `hostedUrl`.

### 4.7 Downgrade

```http
POST /v1/billing/downgrade
{ "planSlug": "team" }
```

Takes effect at `currentPeriodEnd`. Tell the user the effective date. Enterprise stays Contact Sales.

---

## 5. JWT claims (gate UI without extra calls)

Decode the workspace access token after login / refresh:

```typescript
{
  orgPlan: string;              // free | team | business | enterprise
  subscriptionStatus: string;   // active | trialing | past_due | canceled | unpaid | paused
  entitlements: string[];       // feature keys
  role: string;                 // org_admin | manager | employee
}
```

**Always refresh after Checkout success or Portal return** — claims do not update until refresh.

---

## 6. Payment failure UX

| Status | Banner | CTA |
|--------|--------|-----|
| `past_due` | Payment failed — update payment method. Writes return `403 SUBSCRIPTION_READ_ONLY`. | Portal |
| `canceled` / `unpaid` | Subscription inactive. | Checkout (reactivate) |
| `trialing` | Optional trial countdown | Upgrade |
| `active` | None | — |

Never imply data deletion. On `past_due`, reads stay allowed; create user/project/session should be blocked or show upgrade.

Global write errors:

| Code | UX |
|------|-----|
| `SUBSCRIPTION_READ_ONLY` | Banner + Portal CTA |
| `SUBSCRIPTION_INACTIVE` | Full-page reactivate |
| `FEATURE_NOT_AVAILABLE` | Upgrade prompt |
| `SEAT_LIMIT_REACHED` | Checkout with more seats |
| `TENANT_SUSPENDED` | Contact support |

---

## 7. End-to-end sequence

```mermaid
sequenceDiagram
  participant Visitor
  participant Portfolio
  participant Gateway
  participant Billing as billing_svc
  participant Stripe
  participant Portal as WorkspacePortal

  Visitor->>Portfolio: Open /pricing
  Portfolio->>Gateway: GET /v1/billing/plans
  Gateway-->>Portfolio: free, team, business
  Visitor->>Portfolio: Sign up (Free)
  Portfolio->>Gateway: POST /v1/auth/register
  Gateway-->>Portfolio: tokens + Free org
  Visitor->>Portal: Choose Professional
  Portal->>Gateway: POST /v1/billing/checkout planSlug=team
  Gateway->>Billing: CREATE_CHECKOUT_SESSION
  Billing->>Stripe: checkout.sessions.create
  Stripe-->>Portal: Checkout URL
  Visitor->>Stripe: Pay
  Stripe->>Billing: webhook checkout.session.completed
  Visitor->>Portal: /billing/success
  Portal->>Gateway: POST /v1/auth/refresh
  Gateway-->>Portal: JWT orgPlan=team
```

---

## 8. Backend readiness

| Capability | Status | FE note |
|------------|--------|---------|
| Public plan catalog | Ready | `GET /plans` |
| Coupon validate | Ready | `POST /offers/validate` |
| Free signup (no card) | Ready | Register → Free subscription |
| Stripe Checkout | Ready | `POST /checkout` → redirect |
| Stripe Customer Portal | Ready | `POST /portal` |
| Subscription / usage / invoices | Ready | org_admin |
| Downgrade at period end | Ready | `POST /downgrade` |
| `past_due` write block | Ready | `SUBSCRIPTION_READ_ONLY` |
| Label “Professional” | UI-only | Map → slug `team` |
| Plan choice during register | Later | No `planSlug` on register yet |
| Paid Stripe trial (`trialDays`) | Later | Catalog shows `0` today |
| Proration preview API | Later | Use Stripe Checkout totals |
| Admin refunds API | Later | Do not invent refund UI |

---

## 9. QA checklists

### Portfolio

- [ ] Pricing loads with no JWT
- [ ] Monthly / Yearly flips `pricePerSeat`
- [ ] Professional CTA stores / sends `plan=team`
- [ ] Free path never opens Stripe
- [ ] Enterprise = Contact Sales only

### Customer portal

- [ ] Billing visible only to `org_admin`
- [ ] Four sections: Plan, Usage, Payment Method, Invoices
- [ ] Checkout redirect works; success refreshes JWT and plan label updates
- [ ] Portal opens for card update
- [ ] `past_due` banner + read-only creates
- [ ] Coupon validate does not crash on invalid codes

---

## 10. Quick copy-paste client

```typescript
// api/billing.ts
export const billingApi = {
  listPlans: () => api.get('/v1/billing/plans'),
  validateCoupon: (couponCode: string, planSlug?: string) =>
    api.post('/v1/billing/offers/validate', { couponCode, planSlug }),
  getSubscription: () => api.get('/v1/billing/subscription'),
  getUsage: () => api.get('/v1/billing/usage'),
  listInvoices: () => api.get('/v1/billing/invoices'),
  checkout: (body: {
    planSlug: 'team' | 'business';
    seats: number;
    interval: 'monthly' | 'annual';
    couponCode?: string;
  }) => api.post('/v1/billing/checkout', body),
  portal: (returnUrl?: string) =>
    api.post('/v1/billing/portal', { returnUrl }),
  downgrade: (planSlug: string) =>
    api.post('/v1/billing/downgrade', { planSlug }),
};

export function displayPlanName(slug: string): string {
  if (slug === 'team') return 'Professional';
  return slug.charAt(0).toUpperCase() + slug.slice(1);
}

export async function redirectToCheckout(
  ...args: Parameters<typeof billingApi.checkout>
) {
  const { data } = await billingApi.checkout(...args);
  window.location.href = data.data.url;
}

export async function redirectToPortal(returnUrl?: string) {
  const { data } = await billingApi.portal(returnUrl);
  window.location.href = data.data.url;
}
```

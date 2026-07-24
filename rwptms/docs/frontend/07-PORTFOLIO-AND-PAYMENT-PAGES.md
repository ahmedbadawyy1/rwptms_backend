# Portfolio, Pricing & Payment Pages — Frontend Handoff

Professional handoff for implementing Taskio billing across **three apps**. Payment ownership is the **Organization / tenant** (`orgId`), never the individual user.

| App | Audience | Base URL | API plane |
|-----|----------|----------|-----------|
| **Public marketing / portfolio** | Anonymous visitors | `https://taskio.digital` (or portfolio site) | Public `GET /v1/billing/plans` + auth register |
| **Customer workspace portal** | Org admins & members | `https://{slug}.taskio.digital` | `/v1/billing/*` (org JWT) |
| **Taskio platform admin** | Internal staff | `https://admin.taskio.digital` | `/v1/platform/*` (platform JWT) |

**Deep API contracts:** [api/32-billing-frontend-integration.md](../api/32-billing-frontend-integration.md) · [apps/billing-svc/customer-portal.md](./apps/billing-svc/customer-portal.md) · [apps/billing-svc/platform-admin-portal.md](./apps/billing-svc/platform-admin-portal.md) · [api-reference/billing-svc.md](./api-reference/billing-svc.md) · [api-reference/platform-admin-api.md](./api-reference/platform-admin-api.md)

**Gateway controllers:** `apps/gateway/src/controllers/billing/billing.controller.ts`, platform tenants / plan-builder / analytics / coupons.

---

## 0. Backend readiness (ship this sprint)

| Capability | Status | Notes for FE |
|------------|--------|--------------|
| Public plan catalog | **Ready** | `GET /v1/billing/plans` |
| Coupon validate | **Ready** | `POST /v1/billing/offers/validate` |
| Free signup (no card) | **Ready** | `POST /v1/auth/register` → Free subscription auto-created |
| Stripe Checkout upgrade | **Ready** | `POST /v1/billing/checkout` → hosted payment URL |
| Stripe Customer Portal | **Ready** | `POST /v1/billing/portal` (payment method, cancel) |
| Subscription + usage + invoices | **Ready** | org_admin endpoints below |
| Schedule downgrade EOB | **Ready** | `POST /v1/billing/downgrade` |
| `past_due` read-only writes | **Ready** | `403 SUBSCRIPTION_READ_ONLY` |
| Platform tenants / subscriptions / MRR | **Ready** | `/v1/platform/*` |
| Marketing name “Professional” | **UI-only** | Map label → API slug `team` |
| Plan choice **during** register | **Needs backend later** | Register has no `planSlug`; choose plan after login |
| Paid Stripe trial (14 days, card) | **Needs backend later** | Public plans have `trialDays: 0` |
| Proration “amount due today” preview | **Needs backend later** | Stripe Checkout shows the total |
| 7-day grace → suspend lifecycle | **Needs backend later** | Failure → immediate `past_due` write-block |
| Admin refunds / global invoices list | **Needs backend later** | Use org invoices + `past_due` subscriptions as proxy |

---

## 1. Plan catalog contract

### Marketing label ↔ API slug

| Marketing UI label | API `planSlug` | Public catalog? | Default CTA |
|--------------------|----------------|-----------------|-------------|
| Free / Trial | `free` | Yes | Start Free (no card) |
| Professional | `team` | Yes | Choose Plan → Checkout |
| Business | `business` | Yes | Choose Plan → Checkout |
| Enterprise | `enterprise` | **No** (`isPublic: false`) | Contact Sales |

Always send **`team`** / **`business`** / **`free`** in API bodies. Show “Professional” only in copy.

### Fetch catalog

```http
GET /v1/billing/plans
```

No auth. Envelope: `{ success, data: Plan[] }` (see [05-API-REQUEST-RESPONSE-GUIDE.md](./05-API-REQUEST-RESPONSE-GUIDE.md)).

```typescript
interface Plan {
  id: string;
  slug: 'free' | 'team' | 'business' | 'enterprise';
  name: string;                 // API name is "Team" — FE may display "Professional"
  tagline: string;
  maxUsers: number | null;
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
    limitValue: number | null;  // e.g. screenshots/month, meeting hours
  }>;
  offers?: Array<{ /* public coupons */ }>;
}
```

### Pricing page card fields (how to bind)

| Card row | Source |
|----------|--------|
| Price per user / month | `pricing.find(p => p.interval === selected).pricePerSeat` |
| Billing frequency toggle | Client toggle `monthly` ↔ `annual` over `pricing[]` |
| Included features | `features.filter(f => f.enabled)` |
| User limits | `maxUsers` (`null` = Unlimited) |
| Project limits | `maxProjects` if present |
| Screenshots / recording limits | `features` where `key` is `monitor.screenshots`, `collab.meetings`, etc. (`limitValue`) |
| Storage limits | Prefer `GET /billing/usage` / subscription `maxStorageGb` once logged in; on public page show from plan metadata if present, else omit or “See plan details” |
| Support level | Marketing copy (not a dedicated API field today) |

Seeded public prices (approx.): Free `$0`, Team/Professional `$8`/seat·mo (`$80` annual), Business `$16`/seat·mo (`$160` annual). Enterprise is custom / Contact Sales.

---

## 2. Surface 1 — Public website Pricing page

**Nav:** Features · **Pricing** · Resources · Login

### Layout

Four columns (or three public + Enterprise card):

1. **Free** — `$0` · Start Free  
2. **Professional** (`team`) — per-seat price · Choose Plan  
3. **Business** — per-seat price · Choose Plan  
4. **Enterprise** — Contact Sales (static card; not returned by public `plans` unless you hardcode)

Monthly / Yearly toggle updates displayed `pricePerSeat` from the matching `pricing.interval`.

Optional coupon field → `POST /v1/billing/offers/validate` `{ couponCode, planSlug }`.

### CTA behavior

| Button | Action |
|--------|--------|
| **Start Free** / Start Free Trial | `→ /signup` or `POST /v1/auth/register` (no card). Treat “trial” as Free tier onboarding until backend enables `trialDays`. |
| **Choose Plan** (Professional / Business) | `→ /signup?plan=team` or `?plan=business` (store in session). After register + login as org_admin, call checkout with that slug. |
| **Contact Sales** | Mailto / form / Calendly — no Stripe. |

Deep link example: `https://taskio.digital/pricing?plan=team&interval=annual`.

### Acceptance

- [ ] Public page loads with no JWT  
- [ ] Prices flip with Monthly / Yearly  
- [ ] Professional CTA stores `plan=team`  
- [ ] Enterprise never calls Checkout  
- [ ] Coupon validation shows valid/invalid without crashing  

---

## 3. Surface 2 — Organization signup / onboarding

```text
Create Organization
        ↓
(optional) Choose Plan
        ↓
Start Free  OR  Pay via Stripe Checkout
        ↓
Organization Created
        ↓
Dashboard
```

### Create workspace (ready today)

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

**No `planSlug` in body.** Backend creates org + Free subscription (`billing.create_free_subscription`). No credit card.

Response includes workspace tokens / `orgId` / `workspaceUrl` (see auth docs). User is `org_admin`.

### Option A — No credit card (recommended default)

1. Register → land on Free / dashboard  
2. Optional post-signup screen: “Choose your plan” (Professional / Business / Enterprise)  
3. Free continue → dashboard  
4. Paid choice → `POST /v1/billing/checkout` then redirect to Stripe  

Copy for Free path:

> Start on Free — no credit card required. Upgrade anytime from Settings → Billing.

### Choose plan UI (after register)

```text
Create Your Workspace
Company Name: [from register]

Choose your plan:
○ Professional   (slug team)
○ Business
○ Enterprise     → Contact Sales

[Continue on Free]   [Upgrade & Pay]
```

### After paid Checkout

1. Stripe redirects to `{PUBLIC_APP_URL}/billing/success`  
2. Client: `POST /v1/auth/refresh` (or login again)  
3. Re-decode JWT `orgPlan`, `subscriptionStatus`, `entitlements[]`  
4. Redirect to dashboard  

### Acceptance

- [ ] Register without card succeeds and org is on `free`  
- [ ] Query `?plan=team` survives signup and opens Checkout once authenticated  
- [ ] Enterprise choice does not open Stripe  

---

## 4. Surface 3 — Org Settings → Billing & Subscription

**Nav (customer portal):**

```text
Organization Settings
├── General
├── Members
├── Roles & Permissions
├── Billing & Subscription   ← org_admin only
├── Integrations
├── Security
└── Audit Logs
```

Hide this route from non-`org_admin` (403 if guessed).

### APIs

| UI block | Method | Path |
|----------|--------|------|
| Current plan | GET | `/v1/billing/subscription` |
| Usage meters | GET | `/v1/billing/usage` |
| Invoices | GET | `/v1/billing/invoices` |
| Upgrade / change seats | POST | `/v1/billing/checkout` |
| Manage / update card | POST | `/v1/billing/portal` |
| Downgrade at period end | POST | `/v1/billing/downgrade` |

### Current Plan

Bind:

| Display | Field |
|---------|-------|
| Plan name | Map `planSlug` (`team` → Professional) |
| Status | `status` |
| Price | `$ {pricePerSeat} × seats / {billingInterval}` |
| Next billing | `currentPeriodEnd` |
| Active users | `seatsUsed / seatsPurchased` (or usage.seats) |
| Trial end | `trialEndsAt` if set |

Buttons:

- **[Upgrade Plan]** → plan picker → Checkout  
- **[Manage Subscription]** → Customer Portal URL  

### Usage

From `GET /v1/billing/usage` (`data`):

| Meter | Bind |
|-------|------|
| Users | `seats.used` / `seats.purchased` or `seats.limit` |
| Projects | `projects.used` / `projects.limit` (`null` = Unlimited) |
| Storage | `storage.usedBytes` → GB; limit `storage.limitGb` |
| Screenshots | `features['monitor.screenshots']` |
| Meetings / video | `features['collab.meetings']` (hours) |

Show progress bars; at limit open Upgrade modal (`SEAT_LIMIT_REACHED`, `PROJECT_LIMIT_REACHED`, etc.).

### Payment Method

No PCI card form in-app. Button **[Update Payment Method]** → `POST /v1/billing/portal` `{ returnUrl }` → redirect to Stripe portal (shows Visa •••• 4242 there).

### Invoices

Table from `GET /v1/billing/invoices`:

| Column | Field |
|--------|-------|
| Number | `number` |
| Date | `created` / period |
| Amount | `amountPaid` or `amountDue` (cents → currency) |
| Status | `status` |
| Download | `pdfUrl` or `hostedUrl` |

### Acceptance

- [ ] Only org_admin sees Billing  
- [ ] Four sections render from live APIs  
- [ ] Portal and Checkout open Stripe URLs  
- [ ] After success, refresh JWT and plan name updates  

---

## 5. Surface 4 — Upgrade / Downgrade flow

```text
Current Plan: Professional (team)
        ↓
[Upgrade Plan]
        ↓
Plan picker: Professional | Business | Enterprise (Contact Sales)
        ↓
Confirm → POST /billing/checkout  (upgrade / seat change)
   or     POST /billing/downgrade (lower plan at period end)
        ↓
Stripe payment page (upgrade)  OR  pending downgrade notice
```

### Upgrade / pay

```typescript
async function startCheckout(planSlug: 'team' | 'business', seats: number, interval: 'monthly' | 'annual') {
  const { data } = await api.post('/billing/checkout', {
    planSlug,
    seats,
    interval,
    couponCode: coupon || undefined,
  });
  window.location.href = data.data.url; // https://checkout.stripe.com/...
}
```

**Proration / “Amount due today”:** backend has **no** preview endpoint. Do **not** invent credits in the UI. Either:

- Skip a fake “Credit −$40” screen and send users straight to Stripe Checkout (recommended), or  
- Show a soft estimate and label it “Final amount confirmed on Stripe.”

### Downgrade

```http
POST /v1/billing/downgrade
{ "planSlug": "team" }
```

Schedules change at end of current period. Tell user: “Takes effect on {currentPeriodEnd}.”

### Acceptance

- [ ] Upgrade opens Checkout with correct `planSlug`  
- [ ] Downgrade does not charge immediately  
- [ ] Enterprise stays Contact Sales  

---

## 6. Surface 5 — Payment failure UX

### Status source

Prefer JWT after login/refresh:

- `subscriptionStatus`: `active` | `trialing` | `past_due` | `canceled` | `unpaid` | `paused`  
- `orgPlan`: plan slug  

Also `GET /v1/billing/subscription`.status.

### Current backend behavior (document honestly)

```text
invoice.payment_failed → status past_due
        ↓
Writes blocked (403 SUBSCRIPTION_READ_ONLY)
Reads still allowed
        ↓
canceled / unpaid → 403 SUBSCRIPTION_INACTIVE
Platform-deactivated org → 403 TENANT_SUSPENDED
```

There is **no** automated 7-day grace clock yet. FE should still show a clear banner and recovery CTA.

### Banner copy

**`past_due`**

> Payment failed — we couldn’t process your payment.  
> Please update your payment method to restore full access.  
> **[Update Payment Method]** → `POST /billing/portal`

**`canceled` / `unpaid`**

> Your subscription is inactive.  
> **[Reactivate Subscription]** → Checkout for current/desired plan  

**`TENANT_SUSPENDED`**

> This workspace is suspended. Contact support or your Taskio admin.

Never imply data deletion. Existing data remains readable while `past_due` (writes restricted).

### Write errors to handle globally

| Code | UX |
|------|-----|
| `SUBSCRIPTION_READ_ONLY` | Banner + portal CTA; disable create user/project/session |
| `SUBSCRIPTION_INACTIVE` | Full-page reactivate |
| `FEATURE_NOT_AVAILABLE` | Upgrade prompt |
| `SEAT_LIMIT_REACHED` | Checkout with more seats |

### Acceptance

- [ ] `past_due` shows warning banner for all roles (billing actions org_admin only)  
- [ ] Create user/project surfaces blocked or show upgrade  
- [ ] Portal updates card and after webhook + refresh, banner clears  

---

## 7. Surface 6 — Platform Admin (Taskio staff)

**Nav suggestion:**

```text
Admin Dashboard
├── Organizations
├── Users
├── Subscriptions
├── Coupons / Offers
├── Plans & Features
├── Failed Payments   ← filter past_due (workaround)
└── Revenue Analytics
```

### Ready APIs (`/v1/platform`, platform JWT)

| Area | Endpoints |
|------|-----------|
| Organizations | `GET/POST /tenants`, `GET /tenants/:orgId`, `PATCH …/status`, `PATCH …/subscription` |
| Subscriptions | `GET /subscriptions?status=&page=&limit=` |
| Plans | `GET/POST /plans`, publish, features, pricing |
| Coupons | `GET/POST /coupons`, redemptions |
| Revenue | `GET /analytics` → `mrr`, `byStatus`, `activeTenants`, … |

### Tenant detail card

| Field | Source |
|-------|--------|
| Organization | tenant org |
| Plan | subscription.planSlug |
| Status | subscription.status |
| MRR estimate | seats × price (or contribute to `/analytics`) |
| Users / seats | subscription seats |
| Next billing | `currentPeriodEnd` |
| Payment status | Derive from `status` (`active`≈Paid, `past_due`≈Failed) |

### Failed Payments (workaround)

`GET /v1/platform/subscriptions?status=past_due` (also `unpaid`). No dedicated failed-payments or refunds API yet — list those statuses and link to tenant detail. Do not invent refund buttons.

### Acceptance

- [ ] Support can read analytics + tenants; only `platform_admin` mutates plans/subscriptions  
- [ ] Subscriptions filter by status  
- [ ] Failed Payments page = `past_due` list with deep links  

---

## 8. End-to-end sequence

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
  Gateway-->>Portfolio: free team business
  Visitor->>Portfolio: Sign up (Free)
  Portfolio->>Gateway: POST /v1/auth/register
  Gateway-->>Portfolio: tokens + Free org
  Visitor->>Portal: Choose Professional
  Portal->>Gateway: POST /v1/billing/checkout
  Gateway->>Billing: CREATE_CHECKOUT_SESSION
  Billing->>Stripe: checkout.sessions.create
  Stripe-->>Portal: Checkout URL
  Visitor->>Stripe: Pay
  Stripe->>Billing: webhook checkout.session.completed
  Billing-->>Portal: subscription active
  Portal->>Gateway: POST /v1/auth/refresh
  Gateway-->>Portal: JWT orgPlan=team
```

---

## 9. JWT claims (all authenticated surfaces)

Decode access token (no extra call for gates):

```typescript
{
  orgPlan: string;              // free | team | business | enterprise
  subscriptionStatus: string;   // active | past_due | …
  entitlements: string[];       // feature keys
}
```

After every successful Checkout or portal return: **refresh token** then re-read claims.

---

## 10. QA checklists (by app)

### Public portfolio

- [ ] Pricing renders from API  
- [ ] Professional maps to `team` in links/checkout  
- [ ] Free signup path has no Stripe  
- [ ] Enterprise = Contact Sales  

### Customer portal

- [ ] Settings → Billing four sections  
- [ ] Checkout + portal redirects  
- [ ] Usage meters match `/usage`  
- [ ] Invoices download links work  
- [ ] `past_due` banner + read-only creates  

### Platform admin

- [ ] Tenants show plan + status  
- [ ] Subscriptions list + status filter  
- [ ] Analytics MRR card  
- [ ] Failed Payments = `past_due` workaround  
- [ ] No fake refund UI  

---

## 11. Related docs

| Doc | Use |
|-----|-----|
| [01-CUSTOMER-WORKSPACE-PORTAL.md](./01-CUSTOMER-WORKSPACE-PORTAL.md) | Workspace routes / roles |
| [02-TASKIO-PLATFORM-ADMIN-PORTAL.md](./02-TASKIO-PLATFORM-ADMIN-PORTAL.md) | Admin route map |
| [06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md](./06-CUSTOMER-SAAS-IMPLEMENTATION-PLAN.md) | Phased SaaS FE build |
| [api/32-billing-frontend-integration.md](../api/32-billing-frontend-integration.md) | Request/response examples |
| [api/38-usage-quotas-support-billing.md](../api/38-usage-quotas-support-billing.md) | Quotas & error codes |

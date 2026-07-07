# Customer Workspace SaaS — Implementation Plan

**Portal:** `https://{slug}.taskio.digital` (`rwptms-portal`)  
**API:** `https://api.taskio.digital/v1/*`  
**Current status:** [38-frontend-api-and-models-status.md](../../38-frontend-api-and-models-status.md) — API clients & types largely done; **SaaS UX (usage, quotas, locks, upgrade) not yet professional**  
**Target:** Production-grade SaaS experience — show usage, lock features at quota, guide users to upgrade

---

## Goal

Make the **customer workspace portal** feel like a professional SaaS product:

1. **Show usage everywhere it matters** — seats, projects, storage, metered features (meeting hours, etc.)
2. **Lock features when quota is exhausted** — disable actions, show clear upgrade path (not silent 403s)
3. **Gate by entitlements** — hide or lock nav for plan features; consistent upgrade CTAs
4. **Subscription lifecycle** — trial, active, past_due, canceled banners and read-only mode
5. **Billing self-serve** — pricing, checkout, portal, invoices, downgrade

Backend APIs for billing, usage, entitlements, and quota enforcement are **complete**. This plan is **frontend-only**.

---

## What is already done (do not rebuild)

From [38-frontend-api-and-models-status.md](../../38-frontend-api-and-models-status.md):

| Area | Status | Location |
|------|--------|----------|
| API client layer | ✅ | `src/api/*.ts` |
| Billing API | ✅ | `src/api/billing.ts` — plans, checkout, subscription, usage |
| Auth + JWT decode | ✅ | `orgPlan`, `subscriptionStatus`, `entitlements` |
| Basic entitlement sidebar | 🟡 Partial | Some nav hidden by entitlement |
| Error codes in interceptor | 🟡 Partial | `FEATURE_NOT_AVAILABLE`, `SEAT_LIMIT_REACHED` |
| Billing settings route | 🟡 Partial | Exists; needs polish |
| Usage UI / quota locks | ❌ Missing | **This plan** |
| Upgrade modals / locked states | ❌ Missing | **This plan** |
| Subscription banners | ❌ Missing | **This plan** |

**API contracts:** [api-reference/billing-svc.md](./api-reference/billing-svc.md), [api/38-usage-quotas-support-billing.md](../api/38-usage-quotas-support-billing.md), [api/35-customer-portal-saas-frontend-guide.md](../api/35-customer-portal-saas-frontend-guide.md)

---

## Build order

Finish in **5 phases**. Each phase is shippable. Phase 0 is cross-cutting — build it first; every later phase depends on it.

```mermaid
flowchart LR
  P0[Phase 0 SaaS shell] --> P1[Phase 1 Usage and quotas]
  P1 --> P2[Phase 2 Billing and upgrade]
  P2 --> P3[Phase 3 Entitlement gating]
  P3 --> P4[Phase 4 Module polish]
```

| Phase | Focus | Outcome |
|-------|--------|---------|
| **0** | Shared SaaS primitives | Hooks, guards, interceptors, design tokens |
| **1** | Usage & quota locks | Meters, disable-at-limit, upgrade CTAs |
| **2** | Billing & subscription | Pricing, checkout, portal, banners |
| **3** | Entitlement gating | Sidebar locks, route guards, feature pages |
| **4** | Per-module polish | HR, monitor, collab, enterprise |

---

## Phase 0 — SaaS foundation layer (Week 1) — **START HERE**

**Outcome:** One shared system for usage, entitlements, quotas, and billing errors. No feature team reinvents this.

### 0.1 Types & constants

**File:** `src/types/billing.ts` (extend existing)

```typescript
export interface UsageMeter {
  used: number;
  limit: number | null; // null = unlimited
  available: boolean;
  unit?: string;
  period?: 'month' | 'day' | 'lifetime';
}

export interface BillingUsage {
  seats: UsageMeter;
  projects: UsageMeter;
  storage: { usedBytes: number; limitGb: number | null; available: boolean };
  features: Record<string, UsageMeter>;
  plan: {
    slug: string;
    status: SubscriptionStatus;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
  };
}

export type QuotaErrorCode =
  | 'PROJECT_LIMIT_REACHED'
  | 'SEAT_LIMIT_REACHED'
  | 'STORAGE_LIMIT_REACHED'
  | 'FEATURE_LIMIT_REACHED'
  | 'QUOTA_EXCEEDED'
  | 'SUBSCRIPTION_READ_ONLY'
  | 'FEATURE_NOT_AVAILABLE'
  | 'FEATURE_NOT_ENTITLED'
  | 'SUBSCRIPTION_INACTIVE'
  | 'TENANT_SUSPENDED';
```

**File:** `src/constants/entitlements.ts` — map feature keys → label, icon, required plan hint (from [35-customer-portal §6](../api/35-customer-portal-saas-frontend-guide.md)).

### 0.2 Data hooks

| Hook | API | Refresh |
|------|-----|---------|
| `useBillingUsage()` | `GET /v1/billing/usage` | On mount, after invite/create/delete, every 5 min in admin layout |
| `useSubscription()` | `GET /v1/billing/subscription` | Billing settings, after Stripe return |
| `useEntitlements()` | JWT `entitlements[]` | After login, org switch, token refresh |
| `useQuotaCheck(key)` | Derived from `useBillingUsage()` | `{ used, limit, percent, isAtLimit, isNearLimit }` |

**Provider:** `BillingUsageProvider` wraps `AdminLayout` (org_admin + manager see summary; employees optional read-only chip).

### 0.3 Guards & wrappers

| Component | Purpose |
|-----------|---------|
| `EntitlementGuard` | Route wrapper — no entitlement → `<FeatureLockedPage feature={key} />` |
| `QuotaGuard` | Wraps create actions — `available: false` → disabled + tooltip |
| `OrgAdminGuard` | Billing, compliance, destructive org settings |
| `SubscriptionGuard` | `canceled` / `unpaid` → full-page subscribe CTA |

### 0.4 Shared UI components

| Component | Props / behavior |
|-----------|------------------|
| `UsageMeterBar` | `used`, `limit`, `label`, `unit` — progress bar; amber at 80%, red at 100% |
| `UsageMeterCompact` | Inline `8 / 10 seats` for headers |
| `UpgradePrompt` | Feature name, plan hint, primary CTA → `/admin/settings/billing` or checkout |
| `UpgradeModal` | Triggered by quota/entitlement errors; coupon field optional |
| `FeatureLockedPage` | Full page: illustration, feature name, benefits, upgrade CTA |
| `FeatureLockedOverlay` | Semi-transparent overlay on cards (e.g. Reports export button) |
| `SubscriptionBanner` | Layout-level: trial countdown, past_due, read-only mode |
| `QuotaExceededToast` | Maps API error code → human message + action |

### 0.5 API interceptor (axios)

Extend `src/api/client.ts` error handler:

| `error.code` | UI action |
|--------------|-----------|
| `FEATURE_NOT_AVAILABLE` / `FEATURE_NOT_ENTITLED` | Open `UpgradeModal` with `error.feature` |
| `SEAT_LIMIT_REACHED` | Open upgrade modal → checkout with more seats |
| `PROJECT_LIMIT_REACHED` | Toast + link to billing |
| `STORAGE_LIMIT_REACHED` | Toast on upload surfaces |
| `FEATURE_LIMIT_REACHED` | Toast with meter context (e.g. meeting hours) |
| `SUBSCRIPTION_READ_ONLY` | Global read-only banner (past_due) |
| `SUBSCRIPTION_INACTIVE` | Redirect to `/pricing` |
| `TENANT_SUSPENDED` | Full-page contact support |

### Phase 0 deliverables

- [ ] `useBillingUsage`, `useQuotaCheck`, `useEntitlements` hooks
- [ ] `BillingUsageProvider` in admin + employee layouts
- [ ] `UsageMeterBar`, `UpgradeModal`, `FeatureLockedPage`, `SubscriptionBanner`
- [ ] Axios interceptor for all quota/billing error codes
- [ ] `hasEntitlement(entitlements, key)` helper (if not already in `session.ts`)
- [ ] Storybook or dev page showcasing all locked/upgrade states (optional but recommended)

**Docs:** [apps/billing-svc/customer-portal.md](./apps/billing-svc/customer-portal.md), [05-API-REQUEST-RESPONSE-GUIDE.md](./05-API-REQUEST-RESPONSE-GUIDE.md)

---

## Phase 1 — Usage display & quota locks (Week 2)

**Outcome:** Users always see how much they have used; create actions are blocked before the API returns 403.

### 1.1 Admin dashboard usage card

**Route:** `/admin/dashboard`  
**UI:** Card grid — Seats, Projects, Storage, top 3 metered features  
**Data:** `useBillingUsage()`  
**Role:** `org_admin`, `manager` (read-only for manager)

```
┌─────────────────────────────────────────┐
│ Plan: Business · Active                 │
│ ┌─────────┐ ┌─────────┐ ┌─────────┐    │
│ │ Seats   │ │Projects │ │ Storage │    │
│ │ 8/100   │ │ 2/3 ⚠   │ │ 1.2/5GB │    │
│ └─────────┘ └─────────┘ └─────────┘    │
│ Meeting hours: 12/50 h this month       │
│ [Manage billing →]                      │
└─────────────────────────────────────────┘
```

### 1.2 Per-surface quota integration

| Surface | Meter | Lock behavior |
|---------|-------|---------------|
| **Users / Invite** | `seats` | Disable invite when `!seats.available`; show `SeatUsageBar` in header |
| **Projects / New project** | `projects` | Disable "Create project" when at limit; `UpgradeModal` on click |
| **File uploads** (tasks, notion, screenshots) | `storage` | Pre-check before upload; show storage bar in settings |
| **Meetings** | `features['collab.meetings']` | Warn at 80%; block schedule at 100% |
| **Voice rooms** | entitlement + optional meter | Entitlement lock if not on plan |
| **Agent install** | `monitor.agent` entitlement | Locked download page |
| **Report exports** | `reports.exports` | Lock export button with overlay |
| **SSO / MFA / Audit** | security.* entitlements | Settings tabs locked |

### 1.3 Quota lock pattern (every create action)

```tsx
function CreateProjectButton() {
  const { projects } = useBillingUsage();
  const atLimit = projects && !projects.available;

  return (
    <>
      <Button disabled={atLimit} onClick={atLimit ? openUpgrade : onCreate}>
        New project
      </Button>
      {atLimit && (
        <Text variant="muted">
          Project limit reached ({projects.used}/{projects.limit}).
          <Link to="/admin/settings/billing">Upgrade plan</Link>
        </Text>
      )}
    </>
  );
}
```

### 1.4 Near-limit warnings

- **80%:** Amber inline hint on meter
- **95%:** Toast once per session per meter
- **100%:** Hard lock + upgrade CTA

### Phase 1 deliverables

- [ ] Dashboard usage card
- [ ] Seat meter on Users page + invite modal
- [ ] Project create lock
- [ ] Storage indicator (org settings or file upload areas)
- [ ] Meeting hours meter (if `collab.meetings` entitled)
- [ ] All surfaces use `QuotaGuard` or equivalent — **no raw 403 without UI**

---

## Phase 2 — Billing, subscription & upgrade flows (Week 3)

**Outcome:** org_admin can self-serve plan changes; everyone sees correct subscription state.

### 2.1 Subscription status banner (all layouts)

Read from JWT; refresh token after Stripe return (`/billing/success`).

| `subscriptionStatus` | Banner |
|------------------------|--------|
| `trialing` | Blue — "Trial ends in N days" + Upgrade |
| `active` | Hidden |
| `past_due` | Red — "Update payment" → Stripe portal |
| `canceled` | Orange — "Resubscribe" → checkout |
| `unpaid` | Red — read-only mode indicator |

### 2.2 Billing settings page (`/admin/settings/billing`)

**APIs:** `GET /billing/subscription`, `GET /billing/usage`, `GET /billing/invoices`, `POST /billing/portal`, `POST /billing/downgrade`

| Section | Content |
|---------|---------|
| Current plan | Name, status, period end, trial end |
| Usage summary | Full meters (reuse Phase 1 components) |
| Seats | Adjust via checkout / portal |
| Invoices | Table with PDF links |
| Downgrade | Plan picker → confirm at period end |
| Payment | "Manage payment method" → Stripe portal |

### 2.3 Public pricing (`/pricing`)

**API:** `GET /billing/plans`  
**UI:** Plan cards, feature comparison matrix, coupon field on checkout  
**CTA:** `POST /billing/checkout` → redirect to Stripe  
**Return:** `/billing/success` → refresh JWT → redirect dashboard

### 2.4 Upgrade modal (global)

Triggered by: quota lock click, entitlement lock, API interceptor

- Show current plan vs required plan
- Optional coupon: `POST /billing/offers/validate`
- Primary: checkout or portal
- Secondary: "Compare plans" → `/pricing`

### Phase 2 deliverables

- [ ] `SubscriptionBanner` in `AdminLayout` + `EmployeeLayout`
- [ ] Billing settings page (full)
- [ ] Pricing page with feature matrix
- [ ] Checkout + success + cancel routes
- [ ] Invoice list
- [ ] Downgrade flow with confirmation
- [ ] Token refresh after billing events

**Doc:** [api/32-billing-frontend-integration.md](../api/32-billing-frontend-integration.md)

---

## Phase 3 — Entitlement gating & navigation (Week 4)

**Outcome:** Sidebar and routes reflect plan; locked items show upgrade hint (professional, not hidden mystery).

### 3.1 Sidebar strategy

| Entitlement | Nav item | No entitlement |
|-------------|----------|----------------|
| `core.pm` | Projects, Tasks | N/A (base) |
| `pm.scrum` | Sprints | Lock icon + "Team plan" |
| `pm.epics` | Epics | Lock + upgrade |
| `hr.attendance` | Time tracking | Lock |
| `monitor.screenshots` | Screenshots | Lock |
| `collab.meetings` | Meetings | Lock |
| `workspace.notion` | Wiki | Lock |
| `security.sso` | SSO settings | Lock |
| `integrations.webhooks` | Webhooks | Lock |

**Pattern:** Show locked items (greyed + lock icon) for discoverability — click → `FeatureLockedPage` or `UpgradeModal`. Do **not** hide premium features entirely unless product prefers stealth mode.

### 3.2 Route guards

Wrap lazy routes:

```tsx
<Route
  path="meetings/*"
  element={
    <EntitlementGuard feature="collab.meetings">
      <MeetingsRoutes />
    </EntitlementGuard>
  }
/>
```

### 3.3 Employee vs admin visibility

| Check | Billing UI | Locked features |
|-------|------------|-----------------|
| `org_admin` | Full billing settings | Can see upgrade CTAs |
| `manager` | Usage read-only on dashboard | Sees locks; CTA → "Ask your admin" |
| `employee` | No billing routes | Locked nav items hidden or "Not available" |

### Phase 3 deliverables

- [ ] Entitlement-aware sidebar with lock states
- [ ] `EntitlementGuard` on all gated routes (see feature key table in [35-customer-portal §6](../api/35-customer-portal-saas-frontend-guide.md))
- [ ] `FeatureLockedPage` per major module
- [ ] Manager vs employee CTA copy

---

## Phase 4 — Per-module SaaS polish (Week 5–6)

**Outcome:** Every product area handles quotas and entitlements consistently.

### 4.1 Module checklist

Use the same pattern for each: **meter (if any) → QuotaGuard → interceptor fallback → upgrade CTA**.

| Module | Doc | SaaS tasks |
|--------|-----|------------|
| **Users** | [user-svc/customer-portal.md](./apps/user-svc/customer-portal.md) | Seat meter, invite lock |
| **Projects** | [project-svc/customer-portal.md](./apps/project-svc/customer-portal.md) | Project limit lock |
| **Tasks** | [task-svc/customer-portal.md](./apps/task-svc/customer-portal.md) | Scrum/epics entitlement |
| **Time / HR** | [time-svc/customer-portal.md](./apps/time-svc/customer-portal.md) | HR feature entitlements |
| **Agent** | [agent-svc/customer-portal.md](./apps/agent-svc/customer-portal.md) | `monitor.agent` lock |
| **Screenshots** | [screenshot-svc/customer-portal.md](./apps/screenshot-svc/customer-portal.md) | `monitor.screenshots` + storage |
| **Reports** | [report-svc/customer-portal.md](./apps/report-svc/customer-portal.md) | `reports.exports` lock |
| **Meetings** | [meeting-svc/customer-portal.md](./apps/meeting-svc/customer-portal.md) | Hours meter |
| **Comm / Voice** | [comm-svc/customer-portal.md](./apps/comm-svc/customer-portal.md) | `collab.voice` lock |
| **Notion** | [notion-svc/customer-portal.md](./apps/notion-svc/customer-portal.md) | `workspace.notion` lock |
| **Admin / Audit** | [admin-svc/customer-portal.md](./apps/admin-svc/customer-portal.md) | `security.audit` lock |
| **Integrations** | [auth-svc/customer-portal.md](./apps/auth-svc/customer-portal.md) | SSO, API keys, webhooks |
| **Compliance** | [compliance-svc/customer-portal.md](./apps/compliance-svc/customer-portal.md) | GDPR export (org_admin) |
| **Support** | [support-svc/customer-portal.md](./apps/support-svc/customer-portal.md) | Ticket create (org_admin) |

### 4.2 Enterprise touches

- [ ] SSO settings behind `security.sso`
- [ ] MFA policy behind `security.mfa`
- [ ] API keys page (if entitled)
- [ ] Audit log viewer behind `security.audit`
- [ ] Compliance export/delete requests (org_admin)

### Phase 4 deliverables

- [ ] Each module row in checklist completed
- [ ] No module shows generic "Error 403" for billing/quota
- [ ] E2E smoke: free plan → hit project limit → upgrade → unlock

---

## File structure (recommended)

```
src/
  api/
    billing.ts              # exists — add getUsage, getInvoices if missing
    client.ts               # extend error interceptor
  billing/
    BillingUsageProvider.tsx
    hooks/
      useBillingUsage.ts
      useQuotaCheck.ts
      useSubscription.ts
    components/
      UsageMeterBar.tsx
      UsageMeterCompact.tsx
      UpgradePrompt.tsx
      UpgradeModal.tsx
      FeatureLockedPage.tsx
      FeatureLockedOverlay.tsx
      SubscriptionBanner.tsx
    constants/
      entitlements.ts
      quota-messages.ts
  auth/
    guards/
      EntitlementGuard.tsx
      QuotaGuard.tsx
      OrgAdminGuard.tsx
      SubscriptionGuard.tsx
  pages/
    pricing/
    billing/
      BillingSettingsPage.tsx
      BillingSuccessPage.tsx
    locked/
      FeatureLockedPage.tsx   # or under billing/components
```

---

## Testing plan

### Manual E2E scenarios

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Free plan, create projects until limit | Button disabled; upgrade modal |
| 2 | Invite users until seat cap | Invite disabled; seat bar full |
| 3 | Call gated API without entitlement | Upgrade modal, not toast-only |
| 4 | Trial ending in 3 days | Banner with countdown |
| 5 | `past_due` subscription | Red banner; writes blocked with message |
| 6 | Checkout success return | JWT refreshed; plan updated in UI |
| 7 | Manager hits locked feature | "Contact your administrator" CTA |
| 8 | Apply coupon on checkout | Validated via `/billing/offers/validate` |

### Staging verification

Update [38-frontend-api-and-models-status.md](../../38-frontend-api-and-models-status.md) section **E2E staging** as each phase ships.

---

## Success criteria (definition of done)

- [ ] **Usage visible** — org_admin sees meters on dashboard + billing settings; relevant surfaces show inline usage
- [ ] **Proactive locks** — create buttons disabled at quota before API call
- [ ] **Reactive locks** — API quota errors map to upgrade UI via interceptor
- [ ] **Entitlements** — gated routes and nav use shared guards
- [ ] **Subscription lifecycle** — banners for trial, past_due, canceled
- [ ] **Self-serve billing** — pricing → checkout → success → updated plan in app
- [ ] **No regressions** — core PM (P0) flows still pass

---

## Related docs

| Doc | Purpose |
|-----|---------|
| [01-CUSTOMER-WORKSPACE-PORTAL.md](./01-CUSTOMER-WORKSPACE-PORTAL.md) | Route map, roles |
| [38-frontend-api-and-models-status.md](../../38-frontend-api-and-models-status.md) | Current API wiring status |
| [api/35-customer-portal-saas-frontend-guide.md](../api/35-customer-portal-saas-frontend-guide.md) | Entitlements, banners, seat limits |
| [api/38-usage-quotas-support-billing.md](../api/38-usage-quotas-support-billing.md) | Usage API + error codes |
| [api-reference/billing-svc.md](./api-reference/billing-svc.md) | Endpoint contracts |

---

## Suggested sprint mapping

| Sprint | Phase | Demo |
|--------|-------|------|
| S1 | Phase 0 | Hooks + UpgradeModal + interceptor demo |
| S2 | Phase 1 | Dashboard usage + seat/project locks |
| S3 | Phase 2 | Billing page + pricing + banners |
| S4 | Phase 3 | Full sidebar entitlement locks |
| S5–S6 | Phase 4 | Module-by-module polish + E2E |

**Platform admin portal** is separate — see [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](./03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md). Do not mix auth planes.

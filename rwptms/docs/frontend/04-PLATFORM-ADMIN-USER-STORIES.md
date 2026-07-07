# Taskio Company Admin Portal — User Stories

**Actors:**

| Actor | Role | Description |
|-------|------|-------------|
| **Platform Admin** | `platform_admin` | Full access — provisioning, billing, ops |
| **Platform Support** | `platform_support` | Read tenants, run support queue, view audit |
| **Customer Org Admin** | (external) | Uses workspace portal — not this app |

**Story ID format:** `PA-{epic}-{number}`  
**Priority:** P0 (must) · P1 (should) · P2 (nice)

---

## Epic E1 — Authentication & shell

### PA-E1-01 — Platform login (P0)

**As a** platform operator  
**I want to** log in with email and password  
**So that** I can access the Taskio control plane securely.

**Acceptance criteria:**
- [ ] Login form at `/login` calls `POST /v1/platform/auth/login`
- [ ] Tokens stored separately from customer portal (`platform_access_token`)
- [ ] On success, redirect to `/` dashboard
- [ ] Invalid credentials show inline error
- [ ] 401 on any API triggers refresh once, then logout

**API:** platform-svc · [platform-admin-portal.md](./apps/platform-svc/platform-admin-portal.md)

---

### PA-E1-02 — Role-based navigation (P0)

**As a** platform support agent  
**I want to** see only menus I am allowed to use  
**So that** I do not hit 403 errors on admin-only pages.

**Acceptance criteria:**
- [ ] `platform_support` sees: Dashboard, Tenants (read), Support, Audit
- [ ] `platform_admin` additionally sees: Provision, Plans, Features, Subscriptions, Coupons, Operators, Operations
- [ ] Write buttons hidden (not just disabled) for unauthorized roles

---

### PA-E1-03 — Logout (P1)

**As a** platform operator  
**I want to** log out  
**So that** my session ends on shared machines.

**Acceptance criteria:**
- [ ] `POST /v1/platform/auth/logout` called
- [ ] Tokens cleared from storage
- [ ] Redirect to `/login`

---

## Epic E2 — Dashboard & observability

### PA-E2-01 — System stats (P1)

**As a** platform operator  
**I want to** see high-level platform stats on the dashboard  
**So that** I know the system is healthy.

**Acceptance criteria:**
- [ ] Cards: total orgs, total users, active sessions, uptime
- [ ] Data from `GET /v1/platform/stats`
- [ ] Auto-refresh every 60s (optional toggle)

---

### PA-E2-02 — SaaS analytics (P0)

**As a** platform admin  
**I want to** see MRR and subscription breakdown  
**So that** I can monitor business health.

**Acceptance criteria:**
- [ ] MRR currency formatted card
- [ ] Chart: subscriptions by status (`active`, `trialing`, `past_due`, `canceled`)
- [ ] Active tenant count vs total org count
- [ ] Data from `GET /v1/platform/analytics`
- [ ] Visible to `platform_support` (read-only)

---

## Epic E3 — Tenant lifecycle

### PA-E3-01 — List tenants (P0)

**As a** platform operator  
**I want to** search and filter tenants  
**So that** I can find a customer organization quickly.

**Acceptance criteria:**
- [ ] Paginated table: name, slug, plan, status, created date
- [ ] Search by name/slug/email
- [ ] Filter: active / inactive
- [ ] Row click → `/tenants/:orgId`

---

### PA-E3-02 — Provision new tenant (P0)

**As a** platform admin  
**I want to** provision a new customer organization  
**So that** they can start using Taskio without self-serve signup.

**Acceptance criteria:**
- [ ] Wizard at `/tenants/provision` with validated form
- [ ] Plan picker from `GET /plans`
- [ ] Success: show `workspaceUrl`, copy invite link if `inviteToken`
- [ ] If `linkedExistingAccount: true`, explain multi-org login
- [ ] Handle `403 ACCOUNT_SUSPENDED`, `500 PROVISION_FAILED`

**API:** `POST /v1/platform/tenants`

---

### PA-E3-03 — Tenant detail overview (P0)

**As a** platform operator  
**I want to** view tenant details  
**So that** I understand their subscription and admin contact.

**Acceptance criteria:**
- [ ] Tabs: Overview, Subscription, Entitlements, Overrides, Enterprise
- [ ] Overview: org name, slug, workspace link, admin email, seat usage
- [ ] "Open workspace" opens `workspaceUrl` in new tab

---

### PA-E3-04 — Activate / deactivate tenant (P0)

**As a** platform admin  
**I want to** suspend a tenant  
**So that** I can block access for non-payment or abuse.

**Acceptance criteria:**
- [ ] Toggle calls `PATCH /tenants/:orgId/status` with `{ isActive: false }`
- [ ] Confirmation modal with warning text
- [ ] Inactive tenants show badge in list

---

### PA-E3-05 — Change tenant subscription (P1)

**As a** platform admin  
**I want to** override a tenant's plan or seat count  
**So that** I can handle enterprise deals.

**Acceptance criteria:**
- [ ] Form: plan slug, seats, billing interval
- [ ] `PATCH /tenants/:orgId/subscription`
- [ ] Success toast + refresh tenant detail

---

## Epic E4 — Plan builder & monetization

### PA-E4-01 — Feature catalog (P1)

**As a** platform admin  
**I want to** manage the global feature catalog  
**So that** plans can gate product capabilities.

**Acceptance criteria:**
- [ ] List all features with key, name, description
- [ ] Create new feature via `POST /features`
- [ ] Feature keys match customer JWT entitlements (e.g. `core.pm`)

---

### PA-E4-02 — Create and edit plans (P0)

**As a** platform admin  
**I want to** define plans with features and pricing  
**So that** customers can subscribe to the right tier.

**Acceptance criteria:**
- [ ] Plan list with publish status, Stripe IDs
- [ ] Editor: metadata, feature matrix (`enabled` + `limitValue`), monthly/yearly pricing
- [ ] `PUT /plans/:id/features`, `PUT /plans/:id/pricing`
- [ ] Save draft without publish

---

### PA-E4-03 — Publish plan to Stripe (P0)

**As a** platform admin  
**I want to** publish a plan to Stripe  
**So that** checkout works for customers.

**Acceptance criteria:**
- [ ] "Publish" button with confirmation
- [ ] `POST /plans/:planId/publish`
- [ ] Show `stripeProductId` / price IDs on success
- [ ] Display Stripe errors clearly

---

### PA-E4-04 — View all subscriptions (P1)

**As a** platform admin  
**I want to** see subscriptions across all tenants  
**So that** I can find billing issues.

**Acceptance criteria:**
- [ ] Table: org name, plan, status, seats, renewal date
- [ ] Filter by status
- [ ] Link org → tenant detail

---

### PA-E4-05 — Per-tenant feature overrides (P1)

**As a** platform admin  
**I want to** enable features for one tenant outside their plan  
**So that** I can honor custom contracts.

**Acceptance criteria:**
- [ ] Overrides tab on tenant detail
- [ ] Add override: feature key, enabled, optional `limitValue`
- [ ] Delete override
- [ ] `GET/POST/DELETE .../feature-overrides`

---

### PA-E4-06 — Coupon management (P1)

**As a** platform admin  
**I want to** create promotional coupons  
**So that** marketing campaigns can offer discounts.

**Acceptance criteria:**
- [ ] List coupons with code, plan, discount %, redemptions, expiry
- [ ] Create form: code, name, discount, duration, plan, max redemptions, dates
- [ ] Coupon detail: `GET /coupons/:id` — edit name, discount, dates, max redemptions, active/public
- [ ] Redemptions panel: `GET /coupons/:id/orgs` — orgs that used coupon, link to tenant
- [ ] Deactivate via `PATCH /coupons/:id` `{ isActive: false }`
- [ ] Plan detail subscribers tab: `GET /plans/:planId/subscribers` with status filter
- [ ] Plan dropdown from `GET /plans`

---

## Epic E5 — Support operations

### PA-E5-01 — Support ticket queue (P0)

**As a** platform support agent  
**I want to** see open customer support tickets  
**So that** I can respond in a timely manner.

**Acceptance criteria:**
- [ ] Queue at `/support` with status tabs
- [ ] Columns: ID, org, subject, status, assignee, updated
- [ ] `GET /support/tickets?status&page`

---

### PA-E5-02 — Reply to ticket (P0)

**As a** platform support agent  
**I want to** reply to a customer ticket  
**So that** I can resolve their issue.

**Acceptance criteria:**
- [ ] Thread view: customer vs operator messages
- [ ] Reply composer calls `POST .../messages` with `operatorId` from JWT
- [ ] Status dropdown: open → in_progress → waiting_customer → resolved → closed

---

### PA-E5-03 — Assign ticket (P1)

**As a** platform admin  
**I want to** assign tickets to operators  
**So that** work is distributed across the team.

**Acceptance criteria:**
- [ ] Assignee dropdown from `GET /operators`
- [ ] `PATCH /support/tickets/:id/assign`

---

## Epic E6 — Governance & compliance

### PA-E6-01 — Platform audit log (P1)

**As a** platform operator  
**I want to** browse platform audit events  
**So that** I can investigate who changed what.

**Acceptance criteria:**
- [ ] Filters: operator, target org, action, date range
- [ ] Expandable rows with `oldValues` / `newValues` diff
- [ ] `GET /audit-events`

---

### PA-E6-02 — Approve GDPR deletion (P2)

**As a** platform admin  
**I want to** approve high-risk org deletion requests  
**So that** data is not destroyed without oversight.

**Acceptance criteria:**
- [ ] Queue at `/compliance/deletions`
- [ ] Approve button → `POST /compliance/deletion-requests/:jobId/approve`
- [ ] Show org name, requested by, date

---

### PA-E6-03 — Manage platform operators (P1)

**As a** platform admin  
**I want to** create and suspend staff accounts  
**So that** only authorized people access the control plane.

**Acceptance criteria:**
- [ ] List operators with role and status
- [ ] Create operator form
- [ ] Suspend via `PATCH /operators/:id/status`
- [ ] ✅ Already implemented — regression only

---

## Epic E7 — Platform operations

### PA-E7-01 — Publish desktop agent (P2)

**As a** platform admin  
**I want to** publish a new agent version  
**So that** customers download the latest desktop app.

**Acceptance criteria:**
- [ ] Form: version, platform, download URL, release notes, mandatory flag
- [ ] `POST /agent-versions` with confirmation modal

---

### PA-E7-02 — Backfill reports (P2)

**As a** platform admin  
**I want to** trigger report backfill for a date range  
**So that** analytics are corrected after incidents.

**Acceptance criteria:**
- [ ] Form: from date, to date, optional org ID
- [ ] `POST /reports/backfill-daily`
- [ ] Danger confirmation

---

## Story → phase mapping

| Phase | Stories |
|-------|---------|
| **Phase 1** | PA-E1-*, PA-E3-01–04, PA-E2-01 |
| **Phase 2** | PA-E2-02, PA-E4-*, PA-E3-05 |
| **Phase 3** | PA-E5-*, PA-E6-01–02, PA-E7-* |
| **Phase 4** | PA-E6-03 regression, polish, E2E |

---

## Related documents

- [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](./03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md)
- Per-service specs: [apps/README.md](./apps/README.md)

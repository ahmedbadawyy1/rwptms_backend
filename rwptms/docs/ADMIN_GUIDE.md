# Admin Guide — Taskio Platform Operators

## Document Information

| Field | Value |
|-------|-------|
| **System Name** | Taskio Platform Admin Portal (RWPTMS control plane) |
| **Software Version** | `0.0.1` |
| **Document Version** | 1.0 |
| **Date** | 13 July 2026 |
| **Audience** | `platform_admin`, `platform_support` |
| **API Base** | `/v1/platform/*` |
| **JWT Audience** | `platform` |

**Accuracy note:** Platform admin SPA source is not present in this repository (deleted; compiled remnants under `dist/admin-portal/`). Routes and behaviors below are taken from handoff documentation and gateway controllers. UI screenshots: [Insert Screenshot Here] placeholders.

Companion: [USER_GUIDE.md](./USER_GUIDE.md) (customer workspace).

---

## 1. Purpose

The Platform Admin Portal is the internal control plane used by Taskio staff to:

- Provision and manage customer tenants (organizations)
- Build and publish subscription plans and features
- Manage coupons and subscriptions
- Handle cross-tenant support tickets
- Review platform audit events
- Approve high-risk GDPR deletion jobs
- Manage platform operators

Customer organization users **must not** use this portal. Workspace JWTs are rejected on platform routes.

---

## 2. Access and Authentication

### 2.1 Login

**Route:** `/login`  
**API:** `POST /v1/platform/auth/login`

[Insert Screenshot Here — Platform Login]

**Response fields:** `accessToken`, `refreshToken`, `operatorId`, `role`

| Action | API |
|--------|-----|
| Refresh | `POST /v1/platform/auth/refresh` |
| Logout | `POST /v1/platform/auth/logout` |

Store platform tokens separately from customer portal tokens (e.g. `platform_access_token`).

### 2.2 Bootstrap first operator (operations)

```bash
pnpm migration:run:platform-svc
pnpm platform:operator:create \
  --email admin@taskio.digital \
  --role platform_admin \
  --password '...'
```

Requires `platform-svc` running for NATS auth handlers.

---

## 3. Roles

| Capability | platform_admin | platform_support |
|------------|:--------------:|:----------------:|
| Dashboard / analytics | ✓ | ✓ (read) |
| List / view tenants | ✓ | ✓ |
| Provision tenant | ✓ | — |
| Activate / deactivate tenant | ✓ | — |
| Change tenant subscription | ✓ | — |
| Plan builder / features | ✓ | — |
| Coupons | ✓ | — |
| Operators | ✓ | — |
| Support queue | ✓ | ✓ |
| Audit log | ✓ | ✓ |
| Compliance deletion approval | ✓ | — |
| Ops (agent publish, report backfill) | ✓ | — |

---

## 4. Navigation Map

```
/login
/                          → dashboard
/tenants
/tenants/provision
/tenants/:orgId
/plans
/plans/:planId
/features
/subscriptions
/coupons                   → platform_admin
/support
/support/:id
/audit
/operators                 → platform_admin
/compliance/deletions
/settings
```

Compiled `dist/admin-portal` currently registers a subset (`/login`, `/`, `/tenants`, `/tenants/provision`, `/tenants/:orgId`, `/audit`). Additional pages exist as modules in dist but may not be wired — **Requires Developer Confirmation** for production route completeness.

```mermaid
flowchart TB
  Login[/login] --> Dash[/]
  Dash --> Tenants[/tenants]
  Dash --> Plans[/plans]
  Dash --> Support[/support]
  Dash --> Audit[/audit]
  Tenants --> Provision[/tenants/provision]
  Tenants --> Detail[/tenants/:orgId]
```

---

## 5. Dashboard

[Insert Screenshot Here — Platform Dashboard]

| Widget | API |
|--------|-----|
| Quick stats | `GET /v1/platform/stats` |
| Analytics (tenants, MRR, subscription breakdown) | `GET /v1/platform/analytics` |

Refresh interval guidance in handoffs: ~60 seconds.

---

## 6. Tenant Management

### 6.1 List tenants

**Route:** `/tenants`  
**API:** `GET /v1/platform/tenants?page&limit&search&isActive`

| Column / filter | Purpose |
|-----------------|---------|
| Search | Find by name/slug/email fields exposed by API |
| Active flag | Filter suspended vs active |
| Pagination | Page through tenants |

[Insert Screenshot Here — Tenant List]

### 6.2 Tenant detail

**Route:** `/tenants/:orgId`  
**API:** `GET /v1/platform/tenants/:orgId`

Actions (admin):

| Action | API |
|--------|-----|
| Activate / deactivate | `PATCH /v1/platform/tenants/:orgId/status` |
| Change plan / seats | `PATCH /v1/platform/tenants/:orgId/subscription` |
| Update slug / metadata | `PATCH /v1/platform/tenants/:orgId/tenant` |
| Feature overrides | `POST/GET/DELETE /v1/platform/tenants/:orgId/feature-overrides` |

### 6.3 Provision tenant

**Route:** `/tenants/provision`  
**API:** `POST /v1/platform/tenants`  
**Role:** `platform_admin` only

**Wizard fields (documented):** organization name, admin email, first/last name, timezone, plan slug, seats, billing interval, send invite email flag.

| Response case | Operator guidance |
|---------------|-------------------|
| 201, `linkedExistingAccount: false` | New account; show invite link / confirm email sent |
| 201, `linkedExistingAccount: true` | Existing auth user; org appears in multi-org picker |
| 403 `ACCOUNT_SUSPENDED` | Block; do not proceed |
| 500 `PROVISION_FAILED` | Retry; escalate if persistent |

```mermaid
flowchart TD
  A[Collect provision form] --> B[POST /platform/tenants]
  B --> C{Result}
  C -->|New account| D[Invite / email]
  C -->|Linked existing| E[Advise org picker]
  C -->|Suspended| F[Stop]
  C -->|Failed| G[Retry / escalate]
```

---

## 7. Plan Builder and Features

**Routes:** `/plans`, `/plans/:planId`, `/features`  
**Role:** `platform_admin`

| Action | API |
|--------|-----|
| List / create features | `GET/POST /v1/platform/features` |
| List / create / update plans | `GET/POST/PATCH /v1/platform/plans` |
| Set plan features | `PUT /v1/platform/plans/:planId/features` |
| Set pricing | `PUT /v1/platform/plans/:planId/pricing` |
| Publish to Stripe | `POST /v1/platform/plans/:planId/publish` |
| Create/patch offers | `POST /v1/platform/plans/:planId/offers`, `PATCH /v1/platform/offers/:offerId` |
| List subscriptions | `GET /v1/platform/subscriptions` |

[Insert Screenshot Here — Plan Editor]

**Recommended UI pattern:** Feature catalog → plan editor → pricing tiers → publish with confirmation.

Feature keys available to attach to plans are defined in `libs/shared` `FeatureKey` enum (see User Guide §11.4).

---

## 8. Coupons

**Route:** `/coupons`  
**Role:** `platform_admin`

| Action | API |
|--------|-----|
| List | `GET /v1/platform/coupons` |
| Create | `POST /v1/platform/coupons` |
| Update | `PATCH /v1/platform/coupons/:id` |

[Insert Screenshot Here — Coupons]

---

## 9. Support Queue

**Routes:** `/support`, `/support/:id`  
**Roles:** `platform_admin`, `platform_support`

| Action | API |
|--------|-----|
| List | `GET /v1/platform/support/tickets?status&page` |
| Detail | `GET /v1/platform/support/tickets/:id` |
| Reply | `POST /v1/platform/support/tickets/:id/messages` |
| Change status | `PATCH /v1/platform/support/tickets/:id/status` |
| Assign | `PATCH /v1/platform/support/tickets/:id/assign` |

[Insert Screenshot Here — Support Queue]

Status filters documented: open, pending, resolved (exact enum values: **Requires Developer Confirmation** against support entity).

---

## 10. Audit Log

**Route:** `/audit`  
**API:** `GET /v1/platform/audit-events?operatorId&targetOrgId&action&page`

[Insert Screenshot Here — Platform Audit]

Use for investigations of operator actions against tenants.

---

## 11. Operators

**Route:** `/operators`  
**Role:** `platform_admin`

Create and manage platform operator accounts and roles (`platform_admin` | `platform_support`). Exact form fields beyond bootstrap CLI: **Requires Developer Confirmation** against platform operator APIs.

---

## 12. Compliance Deletions

**Route:** `/compliance/deletions`  
**Role:** `platform_admin`  
**API:** `POST /v1/platform/compliance/deletion-requests/:jobId/approve`

Approve high-risk customer GDPR deletion jobs after verification. Do not approve without confirming legal/process clearance.

[Insert Screenshot Here — Deletion Approvals]

---

## 13. Settings

**Route:** `/settings`  
Operator profile and logout. Additional platform settings: **Requires Developer Confirmation.**

---

## 14. Security Rules for Operators

1. Never place workspace customer tokens in this portal.
2. Prefer least privilege: use `platform_support` for ticket-only staff.
3. Treat tenant PII and GDPR jobs as confidential.
4. All mutating actions should be attributable via platform audit events.
5. Production access should be over HTTPS only (`admin.taskio.digital` pattern).

---

## 15. Related Documentation

- `docs/frontend/02-TASKIO-PLATFORM-ADMIN-PORTAL.md`
- `docs/api/33-taskio-admin-portal.md`
- `docs/api/37-platform-tenant-provision-workflow.md`
- `docs/frontend/apps/platform-svc/platform-admin-portal.md`
- `docs/frontend/apps/billing-svc/platform-admin-portal.md`

# Taskio Platform Admin Portal — Frontend Integration Guide

Handoff for building **Taskio internal staff** portal at `https://admin.taskio.digital`.

**Audience:** Senior frontend engineers  
**API base:** `https://api.taskio.digital/v1/platform`  
**Auth:** Platform JWT (`aud: "platform"`) — **never** workspace tokens

---

## 1. Application shell

### Route map

```
/login                     → POST /platform/auth/login
/                          → dashboard (stats + analytics)
/tenants                   → tenant list
/tenants/:orgId            → tenant detail
/tenants/provision         → new tenant wizard
/plans                      → plan builder
/plans/:planId             → plan editor (features, pricing)
/features                  → feature catalog
/subscriptions             → all org subscriptions
/coupons                   → platform_admin only
/support                   → ticket queue
/support/:id               → ticket detail
/audit                     → platform audit events
/operators                 → platform_admin only
/compliance/deletions      → approve GDPR deletion jobs
/settings                  → operator profile / logout
```

### Role-based nav

| Nav item | platform_admin | platform_support |
|----------|:--------------:|:----------------:|
| Dashboard / analytics | ✓ | ✓ (read) |
| Tenants | ✓ | ✓ (read) |
| Provision tenant | ✓ | — |
| Plan builder | ✓ | — |
| Coupons | ✓ | — |
| Operators | ✓ | — |
| Support queue | ✓ | ✓ |
| Audit log | ✓ | ✓ |
| Compliance approvals | ✓ | — |
| Ops (agent publish, backfill) | ✓ | — |

---

## 2. Environment

| Variable | Example |
|----------|---------|
| `VITE_PLATFORM_API_BASE_URL` | `https://api.taskio.digital/v1/platform` |
| `VITE_API_BASE_URL` | `https://api.taskio.digital/v1` (only for public `/billing/plans` if needed) |

Store tokens separately from customer portal (`platform_access_token`).

---

## 3. Authentication

| Action | Method | Path |
|--------|--------|------|
| Login | POST | `/platform/auth/login` |
| Refresh | POST | `/platform/auth/refresh` |
| Logout | POST | `/platform/auth/logout` |

### Login response

```json
{
  "data": {
    "accessToken": "eyJ...",
    "refreshToken": "eyJ...",
    "operatorId": "uuid",
    "role": "platform_admin"
  }
}
```

### Bootstrap first operator (ops, not frontend)

```bash
pnpm migration:run:platform-svc
pnpm platform:operator:create \
  --email admin@taskio.digital \
  --role platform_admin \
  --password '...'
```

Requires `platform-svc` running for NATS auth handlers.

**Doc:** [apps/platform-svc/platform-admin-portal.md](./apps/platform-svc/platform-admin-portal.md) · [api/33-taskio-admin-portal.md](../api/33-taskio-admin-portal.md)

---

## 4. Module → API mapping

### 4.1 Dashboard

| Widget | API |
|--------|-----|
| Tenant counts, MRR, subscription breakdown | `GET /platform/analytics` |
| Quick stats | `GET /platform/stats` |

Build charts from analytics payload; refresh on interval (60s).

---

### 4.2 Tenants (`platform-svc` + `user-svc` + `billing-svc`)

| Action | API | Role |
|--------|-----|------|
| List tenants | `GET /platform/tenants?page&limit&search&isActive` | admin, support |
| Tenant detail | `GET /platform/tenants/:orgId` | admin, support |
| **Provision** | `POST /platform/tenants` | admin |
| Activate / deactivate | `PATCH /platform/tenants/:orgId/status` | admin |
| Change plan / seats | `PATCH /platform/tenants/:orgId/subscription` | admin |
| Update slug / metadata | `PATCH /platform/tenants/:orgId/tenant` | admin |

#### Provision wizard (critical UX)

Collect: org name, admin email, first/last name, timezone, plan slug, seats, billing interval, send invite email.

Handle responses:

| Case | UI |
|------|-----|
| 201 + `linkedExistingAccount: false` | Show invite link / "email sent" |
| 201 + `linkedExistingAccount: true` | "User already has account — they will see new org in picker" |
| 403 `ACCOUNT_SUSPENDED` | Block with message |
| 500 `PROVISION_FAILED` | Retry; show support contact |

**Workflow doc:** [api/37-platform-tenant-provision-workflow.md](../api/37-platform-tenant-provision-workflow.md)

---

### 4.3 Plan builder (`billing-svc`)

| Action | API | Role |
|--------|-----|------|
| List features | `GET /platform/features` | admin |
| Create feature | `POST /platform/features` | admin |
| List plans | `GET /platform/plans` | admin |
| Create plan | `POST /platform/plans` | admin |
| Update plan | `PATCH /platform/plans/:planId` | admin |
| Set plan features | `PUT /platform/plans/:planId/features` | admin |
| Set pricing | `PUT /platform/plans/:planId/pricing` | admin |
| Publish to Stripe | `POST /platform/plans/:planId/publish` | admin |
| Create offer/coupon on plan | `POST /platform/plans/:planId/offers` | admin |
| Patch offer | `PATCH /platform/offers/:offerId` | admin |
| All subscriptions | `GET /platform/subscriptions` | admin |
| Per-tenant feature override | `POST/GET/DELETE /platform/tenants/:orgId/feature-overrides` | admin |

**UI pattern:** Feature catalog (left) → Plan editor (center) → Pricing tiers (right) → Publish button with confirmation.

**Doc:** [apps/billing-svc/platform-admin-portal.md](./apps/billing-svc/platform-admin-portal.md)

---

### 4.4 Coupons

| Action | API | Role |
|--------|-----|------|
| List | `GET /platform/coupons` | admin |
| Create | `POST /platform/coupons` | admin |
| Update | `PATCH /platform/coupons/:id` | admin |

---

### 4.5 Support queue (`support-svc`)

| Action | API | Role |
|--------|-----|------|
| List tickets | `GET /platform/support/tickets?status&page` | admin, support |
| Detail | `GET /platform/support/tickets/:id` | admin, support |
| Reply | `POST /platform/support/tickets/:id/messages` | admin, support |
| Change status | `PATCH /platform/support/tickets/:id/status` | admin, support |
| Assign operator | `PATCH /platform/support/tickets/:id/assign` | admin, support |

**UX:** Queue view with status filters (open, pending, resolved). SLA badges optional.

---

### 4.6 Audit & compliance

| Action | API | Role |
|--------|-----|------|
| Platform audit events | `GET /platform/audit-events?operatorId&targetOrgId&action&page` | admin, support |
| Approve deletion job | `POST /platform/compliance/deletion-requests/:jobId/approve` | admin |

Deletion approval is for high-risk GDPR deletes that need Taskio staff sign-off.

**Doc:** [apps/compliance-svc/platform-admin-portal.md](./apps/compliance-svc/platform-admin-portal.md)

---

### 4.7 Operators (identity)

| Action | API | Role |
|--------|-----|------|
| List operators | `GET /platform/operators` | admin |
| Create operator | `POST /platform/operators` | admin |
| Suspend / activate | `PATCH /platform/operators/:operatorId/status` | admin |

---

### 4.8 Operations

| Action | API | Role |
|--------|-----|------|
| Publish desktop agent version | `POST /platform/agent-versions` | admin |
| Backfill daily reports | `POST /platform/reports/backfill-daily` | admin |

Use guarded modals — these affect all tenants.

---

## 5. API client (separate from customer app)

```typescript
// src/api/platformClient.ts
const platformClient = axios.create({
  baseURL: import.meta.env.VITE_PLATFORM_API_BASE_URL,
});

platformClient.interceptors.request.use((config) => {
  const token = getPlatformAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
```

---

## 6. Deprecated — do not build new UI against these

| Old route | Replacement |
|-----------|-------------|
| `GET /v1/super-admin/*` | `/v1/platform/*` |
| Customer JWT with `super_admin` | Platform login |

Migration script: `pnpm platform:migrate:super-admins`

---

## 7. Implementation checklist

- [ ] Platform auth (login, refresh, logout)
- [ ] Role guard (`platform_admin` vs `platform_support`)
- [ ] Tenant list + detail
- [ ] Provision tenant wizard
- [ ] Dashboard analytics
- [ ] Plan builder (features, plans, publish)
- [ ] Support queue
- [ ] Audit log viewer
- [ ] Operators admin (admin only)
- [ ] Coupons (admin only)

---

## 8. Related documents

| Doc | Purpose |
|-----|---------|
| [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](./03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md) | **Phased plan — what to build first** |
| [04-PLATFORM-ADMIN-USER-STORIES.md](./04-PLATFORM-ADMIN-USER-STORIES.md) | **User stories + acceptance criteria** |
| [00-ARCHITECTURE-ROLES-AND-AUTH.md](./00-ARCHITECTURE-ROLES-AND-AUTH.md) | Two-plane auth |
| [apps/README.md](./apps/README.md) | Per-service detailed platform specs |
| [api/33-taskio-admin-portal.md](../api/33-taskio-admin-portal.md) | API quick reference |
| [35-admin-portal-feature-status.md](../../35-admin-portal-feature-status.md) | API ↔ UI status matrix |

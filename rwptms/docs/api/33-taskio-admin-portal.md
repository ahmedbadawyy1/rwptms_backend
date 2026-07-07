# Taskio Admin Portal — Platform Control Plane

> **Full implementation plan:** [34-admin-portal-frontend-plan.md](./34-admin-portal-frontend-plan.md)

The admin portal is now wired exclusively to the **platform plane** (`/v1/platform/*`).
Platform operators have their own identity (`platform_operators` table) and receive a dedicated JWT with `aud: platform`. Customer tokens are rejected on all platform routes.

**Admin portal:** `https://admin.taskio.digital`  
**Platform API base:** `https://api.taskio.digital/v1/platform`

---

## Authentication (Platform Login)

```http
POST /v1/platform/auth/login
{ "email": "admin@taskio.digital", "password": "..." }
```

Response:
```json
{
  "accessToken": "eyJ...",
  "refreshToken": "eyJ...",
  "operatorId": "uuid",
  "role": "platform_admin"
}
```

The access token has `aud: "platform"` and will be **rejected** by customer (`/v1/*`) routes.

```http
Authorization: Bearer <accessToken>
```

To refresh:
```http
POST /v1/platform/auth/refresh
{ "refreshToken": "..." }
```

---

## Page → API mapping

### Dashboard (`/`)

| Action | API |
|--------|-----|
| Platform stats | `GET /v1/platform/stats` |

### Tenants (`/tenants`)

| Action | API |
|--------|-----|
| List tenants | `GET /v1/platform/tenants?page&limit&search&isActive` |
| Tenant detail | `GET /v1/platform/tenants/:orgId` |
| **Provision new tenant** | `POST /v1/platform/tenants` |
| Activate tenant | `PATCH /v1/platform/tenants/:orgId/status` `{ "isActive": true }` |
| Deactivate tenant | `PATCH /v1/platform/tenants/:orgId/status` `{ "isActive": false }` |
| Update tenant tier | `PATCH /v1/platform/tenants/:orgId/tenant` |
| Subscription override | `PATCH /v1/platform/tenants/:orgId/subscription` |

### Provision New Tenant (`/tenants/provision`)

```http
POST /v1/platform/tenants
{
  "orgName": "Acme Inc",
  "adminEmail": "admin@acme.com",
  "adminFirstName": "Jane",
  "adminLastName": "Doe",
  "timezone": "UTC",
  "planSlug": "team",
  "seats": 10,
  "billingInterval": "monthly",
  "sendInviteEmail": true
}
```

Response (201):

```json
{
  "success": true,
  "data": {
    "orgId": "...",
    "slug": "acme-inc",
    "workspaceUrl": "https://acme-inc.taskio.digital",
    "adminUserId": "...",
    "authUserId": "...",
    "adminEmail": "admin@acme.com",
    "inviteToken": "..." ,
    "linkedExistingAccount": false,
    "message": "Tenant created. Send the invite link to the admin to complete setup."
  }
}
```

**Admin email behavior (multi-org):**

| Case | HTTP | `linkedExistingAccount` | Next step |
|------|------|-------------------------|-----------|
| New email | 201 | `false` | Admin accepts `inviteToken` / invite link |
| Email already has an account | 201 | `true` | Admin signs in with existing password; org picker shows new workspace |
| Suspended account | 403 `ACCOUNT_SUSPENDED` | — | Use another email or reactivate account |
| Invalid body | 400 `VALIDATION_ERROR` | — | Fix form fields |
| Internal failure | 500 `PROVISION_FAILED` | — | Retry; partial auth rows are rolled back automatically |

Full end-to-end workflow (passwords, invite, login, multi-org): **[37-platform-tenant-provision-workflow.md](./37-platform-tenant-provision-workflow.md)**.

### Audit Log (`/audit`)

| Action | API |
|--------|-----|
| List events | `GET /v1/platform/audit-events?operatorId&targetOrgId&action&page&limit` |

### Plan Builder (`/plans`, `/features`, `/subscriptions`)

| Action | API |
|--------|-----|
| List plans | `GET /v1/platform/plans` |
| Create plan | `POST /v1/platform/plans` |
| Update plan | `PATCH /v1/platform/plans/:planId` |
| Set features | `PUT /v1/platform/plans/:planId/features` |
| Set pricing | `PUT /v1/platform/plans/:planId/pricing` |
| Publish to Stripe | `POST /v1/platform/plans/:planId/publish` |
| List features | `GET /v1/platform/features` |
| Create feature | `POST /v1/platform/features` |
| List all subscriptions | `GET /v1/platform/subscriptions` |

### Operators (`/operators`)

| Action | API |
|--------|-----|
| List operators | `GET /v1/platform/operators` |
| Create operator | `POST /v1/platform/operators` |
| Update status | `PATCH /v1/platform/operators/:operatorId/status` |

### Coupons (`/coupons`) — `platform_admin` only

| Action | API |
|--------|-----|
| List coupons | `GET /v1/platform/coupons?page&planId` |
| Create coupon | `POST /v1/platform/coupons` |
| Update coupon | `PATCH /v1/platform/coupons/:id` |

### Support queue (`/support`) — `platform_admin` + `platform_support`

| Action | API |
|--------|-----|
| List tickets | `GET /v1/platform/support/tickets?status&page` |
| Ticket detail | `GET /v1/platform/support/tickets/:id` |
| Operator reply | `POST /v1/platform/support/tickets/:id/messages` |
| Update status | `PATCH /v1/platform/support/tickets/:id/status` |
| Assign operator | `PATCH /v1/platform/support/tickets/:id/assign` |

Requires `support-svc` running. See [38-usage-quotas-support-billing.md](./38-usage-quotas-support-billing.md).

### SaaS analytics (`/` dashboard)

| Action | API |
|--------|-----|
| MRR, subscriptions by status, tenant counts | `GET /v1/platform/analytics` |

### Operations (`platform_admin` only)

| Action | API |
|--------|-----|
| Publish desktop agent | `POST /v1/platform/agent-versions` |
| Backfill daily reports | `POST /v1/platform/reports/backfill-daily` |

---

## Frontend completion guide

**Full handoff for frontend developers:** [35-admin-portal-feature-status.md](../../35-admin-portal-feature-status.md) — feature matrix, API table, types, and prioritized checklist.

---

## Deprecated routes (one-release grace period)

The old `GET /v1/super-admin/*` routes still work but return `Deprecation: true` headers.
They require a customer JWT with `role: super_admin`, which is being phased out.

Migration: run `pnpm platform:migrate:super-admins` to copy existing super_admin users into `platform_operators`, then update the admin portal to use platform credentials.

---

## Role hierarchy

| Role | Permissions |
|------|-------------|
| `platform_admin` | Full access to all platform APIs |
| `platform_support` | Read tenants, audit log, stats, **analytics**, **support queue** |

---

## Bootstrap first operator

```bash
# Start platform DB
docker compose up -d postgres-platform nats

# Run migration + create first admin
pnpm migration:run:platform-svc
pnpm platform:operator:create \
  --email admin@taskio.digital \
  --firstName Jane \
  --lastName Doe \
  --role platform_admin \
  --password 'YourSecurePassword12!'

# Start platform-svc (required for /v1/platform/auth/login)
pnpm start:dev:platform-svc
```

Platform login goes through NATS → `platform-svc`. If you see  
`no subscribers listening to "platform.auth.login"`, `platform-svc` is not running.

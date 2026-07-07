# platform-svc — Company Admin Portal (Detailed Spec)

**Epic:** E1 Auth, E2 Dashboard, E3 Tenants, E6 Operators  
**User stories:** PA-E1-*, PA-E2-01, PA-E3-*, PA-E6-03  
**Phase:** 1 (priority — build first)

---

## 1. Overview

`platform-svc` is the **core backend** for the Taskio company admin portal. It handles:

- Platform operator authentication
- Tenant listing, detail, provisioning
- Platform stats and audit events
- Operator account management

**Frontend repo:** `rwptms/admin-portal`  
**API base:** `{VITE_PLATFORM_API_URL}` → `/v1/platform`

**Endpoint contracts:** [api-reference/platform-admin-api.md](../../api-reference/platform-admin-api.md) (auth, tenants, stats, audit, operators sections)

---

## 2. Files to create / update

```
admin-portal/src/
  api/platform.ts              # all platform-svc calls
  hooks/usePlatformRole.ts
  hooks/usePlatformAuth.ts
  pages/LoginPage.tsx
  pages/DashboardPage.tsx
  pages/tenants/TenantsListPage.tsx
  pages/tenants/TenantDetailPage.tsx
  pages/tenants/ProvisionTenantPage.tsx
  pages/operators/OperatorsPage.tsx
  pages/audit/AuditLogPage.tsx
  components/layout/PlatformSidebar.tsx
  components/tenants/ProvisionSuccessCard.tsx
```

---

## 3. Authentication module

### APIs

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/auth/login` | `{ email, password }` | `{ accessToken, refreshToken, operatorId, role }` |
| POST | `/auth/refresh` | `{ refreshToken }` | new token pair |
| POST | `/auth/logout` | `{ refreshToken }` | `{ ok: true }` |

### TypeScript

```typescript
export interface PlatformSession {
  accessToken: string;
  refreshToken: string;
  operatorId: string;
  role: 'platform_admin' | 'platform_support';
}

export function isPlatformAdmin(role: string) {
  return role === 'platform_admin';
}
```

### Login page (`/login`)

| Element | Behavior |
|---------|----------|
| Email + password | Required, email format |
| Submit | Loading state, disable double-submit |
| Error | Show `error.message` from envelope |
| Success | Save session → `navigate('/')` |

**Acceptance:** PA-E1-01

---

## 4. Dashboard (`/`)

### APIs

```http
GET /v1/platform/stats
GET /v1/platform/analytics
```

### Stats response (example)

```json
{
  "totalOrgs": 42,
  "totalUsers": 890,
  "activeSessionsNow": 156,
  "uptime": "99.97%"
}
```

### Analytics response (example)

```json
{
  "mrr": 12450.0,
  "totalSubscriptions": 128,
  "byStatus": {
    "active": 95,
    "trialing": 12,
    "past_due": 3,
    "canceled": 18
  },
  "activeTenants": 107,
  "orgCount": 42,
  "userCount": 890
}
```

### UI layout

```
┌─────────────────────────────────────────────────────────┐
│ Dashboard                                                │
├─────────────┬─────────────┬─────────────┬───────────────┤
│ Total orgs  │ Total users │ MRR         │ Active tenants│
│ 42          │ 890         │ $12,450     │ 107           │
├─────────────┴─────────────┴─────────────┴───────────────┤
│ [Chart: subscriptions by status]                       │
├─────────────────────────────────────────────────────────┤
│ Quick links: Tenants · Subscriptions · Support · Coupons │
└─────────────────────────────────────────────────────────┘
```

**Acceptance:** PA-E2-01, PA-E2-02

---

## 5. Tenant list (`/tenants`)

### API

```http
GET /v1/platform/tenants?page=1&limit=20&search=acme&isActive=true
```

### Response

```typescript
interface TenantListItem {
  orgId: string;
  orgName: string;
  slug: string;
  workspaceUrl: string;
  isActive: boolean;
  planSlug?: string;
  subscriptionStatus?: string;
  adminEmail?: string;
  createdAt: string;
}

interface PaginatedTenants {
  items: TenantListItem[];
  total: number;
  page: number;
  limit: number;
}
```

### Table columns

| Column | Notes |
|--------|-------|
| Organization | `orgName` + slug subtitle |
| Plan | `planSlug` badge |
| Status | Active (green) / Inactive (red) |
| Admin | `adminEmail` |
| Created | formatted date |
| Actions | View · Activate/Deactivate (admin only) |

### Activate / deactivate

```http
PATCH /v1/platform/tenants/:orgId/status
{ "isActive": false }
```

Modal: "This will block all users in {orgName} from logging in."

**Acceptance:** PA-E3-01, PA-E3-04

---

## 6. Provision tenant (`/tenants/provision`) — **BUILD FIRST after auth**

### API

```http
POST /v1/platform/tenants
```

### Request body

```typescript
interface ProvisionTenantRequest {
  orgName: string;           // min 2 chars
  adminEmail: string;
  adminFirstName: string;
  adminLastName: string;
  timezone?: string;         // default UTC
  planSlug?: string;         // default 'free'
  seats?: number;            // default 1, min 1
  billingInterval?: 'monthly' | 'yearly';
  sendInviteEmail?: boolean; // default true
}
```

### Success response

```typescript
interface ProvisionTenantResponse {
  orgId: string;
  slug: string;
  workspaceUrl: string;
  adminUserId: string;
  adminEmail: string;
  inviteToken?: string;
  linkedExistingAccount: boolean;
  message: string;
}
```

### Wizard steps

1. **Organization** — org name, timezone
2. **Admin user** — email, first/last name
3. **Plan** — plan dropdown (`GET /plans`), seats, interval
4. **Review & submit**

### Success screen

| `linkedExistingAccount` | Copy to show |
|-------------------------|--------------|
| `false` | "Invite sent" + copy link `{workspaceUrl}/invite/accept?token=...` |
| `true` | "Admin already has an account. They will see this org in their login picker." |

### Error handling

| `error.code` | UI |
|--------------|-----|
| `VALIDATION_ERROR` | Field errors |
| `ACCOUNT_SUSPENDED` | Block — contact different email |
| `PROVISION_FAILED` | Retry button + support message |

**Acceptance:** PA-E3-02

---

## 7. Tenant detail (`/tenants/:orgId`)

### API

```http
GET /v1/platform/tenants/:orgId
```

### Tabs

| Tab | Content | APIs |
|-----|---------|------|
| **Overview** | Name, slug, workspace URL, admin, created, seat usage | GET detail |
| **Subscription** | Plan, seats, status, change form | PATCH `.../subscription` |
| **Entitlements** | Read-only list from JWT/plan | from detail payload |
| **Overrides** | Feature override table | billing-svc overrides API |
| **Enterprise** | Tier, notes, custom fields | PATCH `.../tenant` |

### Header actions

- **Open workspace** → `window.open(workspaceUrl)`
- **Deactivate** (admin) → status PATCH

**Acceptance:** PA-E3-03, PA-E3-05

---

## 8. Operators (`/operators`) — admin only

### APIs

| Method | Path |
|--------|------|
| GET | `/operators` |
| POST | `/operators` |
| PATCH | `/operators/:operatorId/status` |

### Create operator form

```json
{
  "email": "support@taskio.digital",
  "firstName": "Sam",
  "lastName": "Support",
  "role": "platform_support",
  "password": "SecurePass12!"
}
```

**Status:** ✅ Implemented — regression test only.

**Acceptance:** PA-E6-03

---

## 9. Audit log (`/audit`)

### API

```http
GET /v1/platform/audit-events?page&limit&operatorId&targetOrgId&action&startDate&endDate
```

### Table

| Column | Field |
|--------|-------|
| Time | `createdAt` |
| Operator | `operatorEmail` or id |
| Action | `action` e.g. `tenant.provision` |
| Target org | link to `/tenants/:targetOrgId` |
| Resource | `resourceType` + `resourceId` |

Expandable row: JSON diff `oldValues` → `newValues`

**Acceptance:** PA-E6-01

---

## 10. Role matrix (enforce in UI)

| Feature | platform_admin | platform_support |
|---------|:--------------:|:----------------:|
| Provision | ✓ | Hide button |
| Deactivate tenant | ✓ | Hide |
| Operators | ✓ | Hide nav |
| Audit read | ✓ | ✓ |
| Stats / analytics | ✓ | ✓ |
| Tenant list/detail read | ✓ | ✓ |

---

## 11. Checklist (platform-svc scope)

- [ ] Login + refresh + logout
- [ ] `usePlatformRole()` hook
- [ ] Sidebar role filtering
- [ ] Dashboard stats + analytics widgets
- [ ] Tenant list with search/filter
- [ ] Provision wizard with success/error states
- [ ] Tenant detail tabs
- [ ] Activate/deactivate with confirmation
- [ ] Audit log with filters
- [ ] Operators page (verify existing)

---

## 12. Related docs

- [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](../../03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md)
- [04-PLATFORM-ADMIN-USER-STORIES.md](../../04-PLATFORM-ADMIN-USER-STORIES.md)
- [api/37-platform-tenant-provision-workflow.md](../../../api/37-platform-tenant-provision-workflow.md)

# Architecture, Roles & Authentication

Senior-level reference for how the backend expects frontends to authenticate, authorize, and scope data.

---

## 1. System topology

```
Browser / Agent / Mobile
        │
        ▼
   API Gateway (:3000)          WS Gateway (:3001)
   /v1/*  /v1/platform/*              Socket.IO
        │                              │
        ├──────── NATS ────────────────┤
        │                              │
   auth-svc   user-svc   project-svc   task-svc   time-svc
   billing    report     admin         comm       notion
   meeting    agent      screenshot    notif      compliance
   support    platform-svc
        │
   PostgreSQL (one DB per service)
   Meilisearch (search index)
   Redis (cache, rate limits)
   S3 (files, GDPR exports)
```

Frontends **only** talk to **gateway** and **ws-gateway**. Never call microservice ports directly.

---

## 2. Two authentication planes

| Plane | JWT `aud` | API prefix | Who |
|-------|-----------|------------|-----|
| **Workspace** (customer) | `workspace` | `/v1/*` (except `/v1/platform/*`, `/v1/scim/*`) | Paying org users |
| **Platform** (Taskio staff) | `platform` | `/v1/platform/*` | `platform_admin`, `platform_support` |

Cross-plane tokens are **rejected**. A workspace JWT on `/v1/platform/tenants` → `401`. A platform JWT on `/v1/projects` → `401`.

### Workspace JWT claims (decode client-side)

```typescript
interface WorkspaceJwt {
  sub: string;           // userId
  aud: 'workspace';
  org: string;           // orgId — all data is tenant-scoped
  role: 'org_admin' | 'manager' | 'employee';
  orgPlan: string;       // e.g. "team"
  subscriptionStatus: 'trialing' | 'active' | 'past_due' | 'canceled' | ...;
  entitlements: string[]; // feature flags from billing-svc
  jti: string;
  iat: number;
  exp: number;
}
```

### Platform JWT claims

```typescript
interface PlatformJwt {
  sub: string;           // operatorId
  aud: 'platform';
  role: 'platform_admin' | 'platform_support';
  jti: string;
  iat: number;
  exp: number;
}
```

No `orgId` on platform tokens — operators act on tenants via explicit `orgId` path params.

---

## 3. Customer org roles

Defined in `UserRole` enum (`libs/shared`).

| Role | Hierarchy | Admin UI (`/admin/*`) | Employee UI (`/employee/*`) |
|------|-----------|----------------------|----------------------------|
| `org_admin` | 3 | Full org admin + billing + compliance | Optional — usually lands on admin dashboard |
| `manager` | 2 | Team oversight, reports, invites (no billing) | Can also use employee views |
| `employee` | 1 | **No access** — redirect to `/employee/*` | Tasks, time, personal reports |

> **`super_admin` is deprecated** on the customer plane. Remove all UI checks for it. Taskio staff use the platform admin portal.

### Route guard pattern (React example)

```tsx
function AdminLayout() {
  const { role } = useAuth();
  if (role === 'employee') return <Navigate to="/employee/dashboard" />;
  return <Outlet />;
}

function BillingSettings() {
  const { role } = useAuth();
  if (role !== 'org_admin') return <Forbidden />;
  return <BillingPage />;
}
```

### What each role typically sees

| Feature area | employee | manager | org_admin |
|--------------|:--------:|:-------:|:---------:|
| My tasks / Kanban | ✓ | ✓ | ✓ |
| My time / check-in | ✓ | ✓ | ✓ |
| Team live dashboard | — | ✓ | ✓ |
| User & team management | — | ✓ | ✓ |
| Productivity reports (team) | — | ✓ | ✓ |
| Org reports & exports | — | partial | ✓ |
| Monitoring policy | — | — | ✓ |
| Billing & subscription | — | — | ✓ |
| GDPR export/delete | — | — | ✓ |
| SSO / SCIM / API keys | — | — | ✓ |
| Audit logs | — | — | ✓ |
| Support tickets (create) | ✓ | ✓ | ✓ |

---

## 4. Project-level roles (second layer)

Org JWT role is **not enough** for task mutations. Users also have a **project membership** role:

| Project role | Capabilities (summary) |
|--------------|------------------------|
| `viewer` | Read, comment |
| `developer` | Create/edit own issues, log time, transition |
| `manager` | Edit any issue, manage sprints/board |
| `admin` | Full project config, members, automations |

**Resolution rules:**

- `org_admin` → treated as project **admin** on all org projects
- Org `manager` → project **manager** capabilities org-wide (can view without membership row)
- Everyone else → must be in `project_members`; capabilities follow that role

Frontend should:

1. Hide "Settings" / "Members" tabs unless user is project admin or org_admin.
2. Disable edit on tasks based on assignee — but **always** handle `403` from API (capability checks are authoritative).

See [PERMISSION_MATRIX.md](../PERMISSION_MATRIX.md) for the full capability table.

---

## 5. Platform operator roles

| Role | Access |
|------|--------|
| `platform_admin` | Tenants, plan builder, coupons, operators, compliance approvals, agent publish, report backfill |
| `platform_support` | Read tenants, stats, analytics, support ticket queue |

```tsx
function CouponsPage() {
  const { role } = usePlatformAuth();
  if (role !== 'platform_admin') return <Forbidden />;
  ...
}
```

---

## 6. Entitlements (plan gating)

Billing attaches **feature keys** to the workspace JWT. Gate navigation client-side; server enforces on guarded routes.

| Entitlement key | Product area |
|-----------------|--------------|
| `core.pm` | Projects & tasks |
| `core.chat` | Channels |
| `pm.scrum` | Sprints |
| `pm.epics` | Epics |
| `hr.attendance` | Check-in/out |
| `hr.leave` | Leave requests |
| `hr.shifts` | Shift management |
| `hr.disputes` | Attendance disputes |
| `monitor.agent` | Desktop agent |
| `monitor.screenshots` | Screenshots |
| `reports.productivity` | Productivity reports |
| `reports.exports` | CSV/PDF export |
| `collab.voice` | Voice rooms |
| `collab.meetings` | Video meetings |
| `workspace.notion` | Wiki pages |
| `security.mfa` | MFA |
| `security.sso` | Enterprise SSO |
| `security.audit` | Audit log viewer |
| `integrations.webhooks` | Outbound webhooks |

```typescript
export function hasEntitlement(
  entitlements: string[] | undefined,
  key: string,
): boolean {
  return entitlements?.includes(key) ?? false;
}
```

After Stripe checkout, call `POST /v1/auth/refresh` so the new plan appears in the token.

---

## 7. Multi-tenant routing

| Pattern | Purpose |
|---------|---------|
| `https://login.taskio.digital` | Central login; org picker if multiple memberships |
| `https://{slug}.taskio.digital` | Workspace SPA; subdomain resolves `orgId` |
| `https://api.taskio.digital/v1` | API gateway |
| `wss://ws.taskio.digital` | WebSocket |

**Tenant resolver middleware** on gateway reads `Host` header or `X-Org-Slug` for subdomain workspaces.

### Multi-org login flow

```
POST /v1/auth/login
  → single org: tokens + workspaceUrl
  → multiple orgs: login_session → POST /v1/auth/login/select-org

GET  /v1/auth/memberships        # org switcher data
POST /v1/auth/switch-org         # new tokens for another org
```

Details: [api/36-multi-org-login.md](../api/36-multi-org-login.md)

---

## 8. Alternative auth for integrations

| Method | Header | Use case |
|--------|--------|----------|
| Workspace JWT | `Authorization: Bearer` | Standard SPA |
| Org API key | `Authorization: Bearer rwptms_...` or `X-Api-Key` | Scripts, CI |
| OAuth access token | `Authorization: Bearer` (scoped) | Third-party apps |
| SCIM bearer | `Authorization: Bearer <scim_token>` | IdP provisioning (`/v1/scim/v2/*`) |

Projects/tasks controllers use `WorkspaceOrApiKeyGuard` — API keys work for automation endpoints documented in [apps/auth-svc/customer-portal.md](./apps/auth-svc/customer-portal.md).

---

## 9. Real-time events

Connect Socket.IO to ws-gateway with the same workspace JWT.

| Event family | Frontend use |
|--------------|--------------|
| `notification.*` | Toast, badge counts |
| `task.*` | Kanban live updates |
| `presence.*` | Online indicators |
| `channel.*` | Chat message stream |

See [FRONTEND_REALTIME_INTEGRATION_2026.md](../FRONTEND_REALTIME_INTEGRATION_2026.md).

---

## 10. Error handling contract

| HTTP | `code` (examples) | Frontend action |
|------|-------------------|-----------------|
| 401 | `UNAUTHORIZED`, `TOKEN_EXPIRED` | Refresh token or redirect login |
| 403 | `FORBIDDEN`, `FEATURE_NOT_ENTITLED` | Show upgrade or "no permission" |
| 404 | `NOT_FOUND` | Empty state |
| 409 | `CONFLICT` | Show validation message |
| 422 | `VALIDATION_ERROR` | Field-level errors |
| 429 | `RATE_LIMITED` | Backoff / retry message |

Always log `requestId` from responses when reporting bugs.

---

## 11. Security checklist for frontend leads

- [ ] Separate apps/tokens for workspace vs platform admin
- [ ] Store refresh tokens in `httpOnly` cookie or secure storage (never localStorage for high-security deployments)
- [ ] Decode JWT only for UI — never trust client claims for authorization
- [ ] Clear tokens on logout; call `POST /v1/auth/logout`
- [ ] Implement token refresh interceptor before expiry
- [ ] Subdomain cookie scope: `Domain=.taskio.digital` only if shared across subdomains
- [ ] Never expose `MEILI_MASTER_KEY`, Stripe secret, or SCIM tokens in frontend env

# project-svc — Platform Admin Portal

## Applicability

**No project management UI** in the Taskio platform admin portal.

Projects are **tenant-private data** managed entirely in the customer workspace.

---

## What admins see instead

On **tenant detail** (`/tenants/:orgId`), show aggregate metrics if returned by platform API:

- Active project count (optional field from `GET /platform/tenants/:orgId`)
- Plan entitlements affecting PM (`core.pm`, `pm.scrum`)

No CRUD on individual projects from platform admin.

---

## Feature overrides (billing)

Platform admin can enable/disable features per tenant regardless of plan:

```http
POST   /v1/platform/tenants/:orgId/feature-overrides
GET    /v1/platform/tenants/:orgId/feature-overrides
DELETE /v1/platform/tenants/:orgId/feature-overrides/:featureKey
```

**UI:** Tenant detail → "Feature overrides" tab — toggles for keys like `core.pm`, `pm.scrum`.

See [billing-svc/platform-admin-portal.md](../billing-svc/platform-admin-portal.md).

---

## Cross-reference

- [platform-svc/platform-admin-portal.md](../platform-svc/platform-admin-portal.md)

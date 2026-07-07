# user-svc — Platform Admin Portal

## Applicability

**No direct user-svc UI** in the Taskio admin portal under normal operations.

User and org records are created **indirectly** when provisioning tenants.

---

## What the admin portal shows (via platform-svc)

Tenant detail page (`/tenants/:orgId`) displays read-only org info from:

```http
GET /v1/platform/tenants/:orgId
```

Typical fields for display:
- `orgName`, `slug`, `workspaceUrl`
- `adminEmail`, `adminUserId`
- `isActive`, `createdAt`
- Subscription summary (from billing-svc via platform API)
- Seat usage

---

## Actions that touch user-svc (server-side)

| Admin action | API | user-svc effect |
|--------------|-----|-----------------|
| Provision tenant | `POST /platform/tenants` | Creates org + admin user |
| Deactivate tenant | `PATCH /platform/tenants/:orgId/status` | Org `isActive` false |
| Update tenant | `PATCH /platform/tenants/:orgId/tenant` | Slug, metadata |

**Do not** build a full user directory editor in platform admin — customers manage users in their workspace.

---

## Optional future UI

| Feature | API | Role |
|---------|-----|------|
| "Impersonate org admin" | Not implemented | — |
| View org user count | Part of tenant detail | support+ |

---

## Cross-reference

- [platform-svc/platform-admin-portal.md](../platform-svc/platform-admin-portal.md)
- [api/37-platform-tenant-provision-workflow.md](../../../api/37-platform-tenant-provision-workflow.md)

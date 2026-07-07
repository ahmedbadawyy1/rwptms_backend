# auth-svc — Platform Admin Portal

## Applicability

**auth-svc does not power the platform admin login.**

Platform operators authenticate via **platform-svc**:

| Method | Path |
|--------|------|
| POST | `/v1/platform/auth/login` |
| POST | `/v1/platform/auth/refresh` |
| POST | `/v1/platform/auth/logout` |

See [platform-svc/platform-admin-portal.md](../platform-svc/platform-admin-portal.md).

---

## What auth-svc still affects (indirectly)

When platform staff **provisions a tenant**, auth-svc creates the org admin user and invite token. The admin portal does **not** call auth-svc directly — it calls:

```http
POST /v1/platform/tenants
```

Response includes `inviteToken`, `adminEmail`, `workspaceUrl` for display in the provision wizard.

---

## No UI to build for auth-svc

| Item | Notes |
|------|-------|
| Platform login page | Uses `/platform/auth/*`, not `/auth/*` |
| Operator MFA | Platform operators — check if platform-svc adds MFA later |
| Customer SSO config | Customer org_admin UI only |

---

## Cross-reference

- Provision flow: [api/37-platform-tenant-provision-workflow.md](../../../api/37-platform-tenant-provision-workflow.md)
- Platform auth: [platform-svc/platform-admin-portal.md](../platform-svc/platform-admin-portal.md)

# platform-svc — Flutter Mobile Integration

**Status:** N/A — internal Taskio staff portal only.

---

## Why N/A

`platform-svc` powers the **Taskio internal admin portal** at `https://admin.taskio.digital`. All routes are under `/v1/platform/*` and require a **platform JWT** (`aud: platform`), not the workspace JWT used by mobile apps.

| Route family | Purpose | Mobile? |
|--------------|---------|---------|
| `/v1/platform/auth` | Platform staff login | No |
| `/v1/platform/tenants` | Tenant provisioning | No |
| `/v1/platform/coupons` | Coupon management | No |
| `/v1/platform/support` | Operator support queue | No |
| `/v1/platform/compliance` | Platform compliance | No |

---

## Customer mobile app

Mobile employees use **workspace JWT** from `POST /v1/auth/login` against `/v1/*` routes documented in the other app guides.

---

## Reference

Platform admin implementation: [../../frontend/apps/platform-svc/platform-admin-portal.md](../../frontend/apps/platform-svc/platform-admin-portal.md)

If you need a separate **Taskio operator mobile app**, create a new Flutter project with platform auth — do not mix platform and workspace tokens in the employee app.

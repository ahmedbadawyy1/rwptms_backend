# time-svc — Platform Admin Portal

## Applicability

**No time/attendance UI** in the platform admin portal.

Attendance is org-internal data in the customer workspace.

---

## Indirect visibility

Tenant detail may show usage metrics (active users, agent hours) via analytics — not raw time sessions.

```http
GET /v1/platform/analytics
```

---

## Feature overrides

Disable HR modules per tenant:

| Key | Effect |
|-----|--------|
| `hr.attendance` | Hide check-in |
| `hr.leave` | Hide leave |
| `hr.shifts` | Hide shifts |

`POST /v1/platform/tenants/:orgId/feature-overrides`

---

## Cross-reference

- [billing-svc/platform-admin-portal.md](../billing-svc/platform-admin-portal.md)

# task-svc — Platform Admin Portal

## Applicability

**No task UI** in the platform admin portal.

Tasks are tenant-scoped and managed in the customer workspace only.

---

## Related platform operations

None directly on task-svc. Report backfill may regenerate analytics derived from tasks:

```http
POST /v1/platform/reports/backfill-daily
```

See [report-svc/platform-admin-portal.md](../report-svc/platform-admin-portal.md).

---

## Tenant feature overrides

To disable PM for a tenant:

```http
POST /v1/platform/tenants/:orgId/feature-overrides
{ "featureKey": "core.pm", "enabled": false }
```

Customer portal will hide projects/tasks nav when JWT lacks entitlement.

---

## Cross-reference

- [billing-svc/platform-admin-portal.md](../billing-svc/platform-admin-portal.md)

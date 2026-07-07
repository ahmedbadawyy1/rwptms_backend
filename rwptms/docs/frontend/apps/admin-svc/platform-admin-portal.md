# admin-svc — Platform Admin Portal

## Applicability

**Org-level admin-svc** (monitoring policy, tenant audit) is customer-only.

Platform staff use **platform audit** instead:

```http
GET /v1/platform/audit-events?operatorId&targetOrgId&action&page
```

---

## 1. Page

**Route:** `/audit` — platform operator actions (provision, plan change, login), not customer org audit.

---

## 2. Difference

| Audit type | API | Portal |
|------------|-----|--------|
| Customer org audit | `/v1/admin/audit-logs` | Customer workspace |
| Platform audit | `/v1/platform/audit-events` | Taskio admin |

Do not merge these tables in one UI.

---

## Cross-reference

- [platform-svc/platform-admin-portal.md](../platform-svc/platform-admin-portal.md) § Audit

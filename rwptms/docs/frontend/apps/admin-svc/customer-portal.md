# admin-svc — Customer SaaS Portal

**Gateway:** `/v1/admin`  
**Entitlements:** `monitor.screenshots`, `security.audit`

---

## 1. Roles

| Feature | employee | manager | org_admin |
|---------|:--------:|:-------:|:---------:|
| Acknowledge policy | ✓ | ✓ | ✓ |
| Monitoring policy | — | — | ✓ |
| Audit logs | — | — | ✓ |
| Policy acknowledgements list | — | — | ✓ |

---

## 2. Pages

| Route | APIs |
|-------|------|
| `/admin/settings/monitoring` | `GET/PATCH /admin/monitoring-policy` |
| `/admin/settings/audit` | `GET /admin/audit-logs` |
| `/admin/settings/governance` | acknowledgements |
| `/employee/onboarding/policy` | `POST /admin/policy-acknowledge` |

---

## 3. API

| Method | Path | Role |
|--------|------|------|
| GET | `/admin/monitoring-policy` | org_admin |
| PATCH | `/admin/monitoring-policy` | org_admin |
| GET | `/admin/policy-acknowledgements` | org_admin |
| POST | `/admin/policy-acknowledge` | all |
| GET | `/admin/audit-logs?page&action&userId&from&to` | org_admin |

---

## 4. Monitoring policy form

| Field | Description |
|-------|-------------|
| screenshotsEnabled | Master toggle |
| captureIntervalMinutes | Number |
| blurEnabled | Privacy |
| retentionDays | Auto-delete |
| consentText | Shown to employees |

---

## 5. Audit log table

Filters: date range, user, action code (`AUTH_LOGIN`, `PROJECT_ARCHIVED`, etc.)  
Columns: time, actor, action, resource type/id, IP

Export: client-side CSV from loaded pages.

---

## 6. Checklist

- [ ] Monitoring policy editor
- [ ] Policy acknowledgement onboarding step
- [ ] Audit log viewer with filters
- [ ] Entitlement `security.audit`

**Deep dive:** [api/10-admin.md](../../../api/10-admin.md) · [api/18-admin-portal-live-and-history.md](../../../api/18-admin-portal-live-and-history.md)

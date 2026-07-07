# compliance-svc — Company Admin Portal (Detailed Spec)

**Epic:** E6 Governance  
**User story:** PA-E6-02  
**Phase:** 3

---

## 1. Overview

Platform admins **approve high-risk GDPR org deletion** requests initiated by customer org_admins.

Customer-facing export/delete UI is in the **workspace portal** — not here.

---

## 2. Page

**Route:** `/compliance/deletions`  
**Role:** `platform_admin` only

---

## 3. API

```http
GET  /v1/platform/compliance/deletion-requests?page=1&limit=50&status=pending_approval
POST /v1/platform/compliance/deletion-requests/:jobId/approve
```

**Auth:** platform admin Bearer token on both routes.

**List query `status` (optional):** `pending_approval`, `in_progress`, `completed`, `failed`, …

---

## 4. UI

### Queue table

| Column | Source |
|--------|--------|
| Job ID | `jobId` |
| Organization | `orgName` / link to tenant |
| Requested by | org admin email |
| Requested at | timestamp |
| Status | `pending_approval`, `running`, `completed`, `failed` |
| Actions | Approve (if pending) |

### Approve flow

1. Click Approve
2. Modal: "This permanently deletes all data for {orgName}. Cannot undo."
3. Type org name to confirm
4. `POST .../approve`
5. Refresh row → status `running` or `completed`

---

## 5. What happens server-side

Delete saga runs across all microservices (auth, user, project, task, …). Platform approval is a governance gate before saga starts.

See [compliance/data-deletion-matrix.md](../../../compliance/data-deletion-matrix.md).

---

## 6. Checklist

- [ ] Deletion queue page (admin only)
- [ ] Approve with confirmation
- [ ] Link to tenant detail
- [ ] Hide from platform_support sidebar

---

## 7. Customer portal (reference)

GDPR export/delete: [customer-portal.md](./customer-portal.md)

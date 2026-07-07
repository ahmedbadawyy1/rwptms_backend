# Data Deletion Matrix (GDPR Delete Saga)

Per-service semantics for org-level deletion orchestrated by `compliance-svc`.

| Service | Data scope | Delete mode | Order |
|---------|------------|-------------|-------|
| billing-svc | Subscriptions, Stripe links | Cancel subscription (soft) | 1 |
| user-svc | Users, teams, org row | Soft deactivate users; org `isActive=false` | 2 |
| task-svc | Issues, comments | Hard delete by `organizationId` | 3 |
| project-svc | Projects, members | Hard delete by `organizationId` | 4 |
| time-svc | Time entries | Hard delete by `organizationId` | 5 |
| comm-svc | Channels, messages | Hard delete by `organizationId` | 6 |
| screenshot-svc | Metadata + MinIO objects | Delete metadata; purge MinIO prefix | 7 |
| auth-svc | Refresh tokens for org members | Revoke sessions | 8 |

**Legal hold:** When `organizations.legal_hold = true`, delete requests return `409 LEGAL_HOLD_ACTIVE`.

**Platform approval:** Org admin submits via `POST /v1/compliance/gdpr/delete`; operator approves via `POST /v1/platform/compliance/deletion-requests/:jobId/approve`.

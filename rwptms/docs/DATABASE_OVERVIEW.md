# Database Overview

## Document Information

| Field | Value |
|-------|-------|
| **System** | RWPTMS / Taskio |
| **Document Version** | 1.0 |
| **Date** | 13 July 2026 |
| **ORM** | TypeORM |
| **Engine** | PostgreSQL 16 |

Full column-level reference: `docs/database-schema-reference.md`.

---

## 1. Architecture Principle

RWPTMS uses **one PostgreSQL database per microservice**.

- No cross-database foreign keys
- Cross-service links are logical UUID references (e.g. `organization_id`, `user_id`, `project_id`)
- Schema evolves via per-service migrations under `apps/<svc>/src/database/migrations/`

```mermaid
flowchart TB
  subgraph DBs
    A[(rwptms_auth)]
    U[(rwptms_users)]
    P[(rwptms_projects)]
    T[(rwptms_tasks)]
    TM[(rwptms_time)]
    AG[(rwptms_agent)]
    SC[(rwptms_screenshots)]
    R[(rwptms_reports)]
    N[(rwptms_notif)]
    AD[(rwptms_admin)]
    C[(rwptms_comm)]
    NO[(rwptms_notion)]
    M[(rwptms_meeting)]
    B[(rwptms_billing)]
    PL[(rwptms_platform)]
    SU[(rwptms_support)]
    CO[(rwptms_compliance)]
  end
```

---

## 2. Service → Database Map

| Service | Env variable | Typical DB name | Local port (`.env.example`) |
|---------|--------------|-----------------|-----------------------------|
| auth-svc | `AUTH_DB_URL` | `rwptms_auth` | 5433 |
| user-svc | `USERS_DB_URL` | `rwptms_users` | 5434 |
| project-svc | `PROJECTS_DB_URL` | `rwptms_projects` | 5435 |
| task-svc | `TASKS_DB_URL` | `rwptms_tasks` | 5436 |
| time-svc | `TIME_DB_URL` | `rwptms_time` | 5437 |
| agent-svc | `AGENT_DB_URL` | `rwptms_agent` | 5438 |
| screenshot-svc | `SCREENSHOTS_DB_URL` | `rwptms_screenshots` | 5439 |
| report-svc | `REPORTS_DB_URL` | `rwptms_reports` | 5440 |
| notif-svc | `NOTIF_DB_URL` | `rwptms_notif` | 5441 |
| admin-svc | `ADMIN_DB_URL` | `rwptms_admin` | 5442 |
| comm-svc | `COMM_DB_URL` | `rwptms_comm` | 5443 |
| notion-svc | `NOTION_DB_URL` | `rwptms_notion` | 5444 |
| meeting-svc | `MEETING_DB_URL` | `rwptms_meeting` | 5445 |
| billing-svc | `BILLING_DB_URL` | `rwptms_billing` | 5455 |
| platform-svc | `PLATFORM_DB_URL` | `rwptms_platform` | 5456 |
| support-svc | `SUPPORT_DB_URL` | `rwptms_support` | 5457 |
| compliance-svc | `COMPLIANCE_DB_URL` | `rwptms_compliance` | 5458 |

Shared local credentials in `.env.example`: user `rwptms`, password `rwptms_secret` (development only).

---

## 3. Entity Inventory by Service

### auth-svc

`auth_users`, `refresh_tokens`, `mfa_secrets`, `password_reset_tokens`, `invitation_tokens`, IdP/OAuth/SCIM-related entities (`idp-connection`, `org-api-key`, `oauth-client`, `oauth-authorization-code`, `scim-token`, `scim-group`).

### user-svc

`organizations`, `users`, `teams`, `team_members`.

### project-svc

`projects`, `project_members`, `project_boards`, `kanban_columns`, `sprints`, `sprint_snapshots`, `workflows`, `automation_rules`, `project_templates`, `project_versions`, `project_labels`, `project_field_definitions`, `project_key_sequences`, `project_teams`, `project_team_member_exclusions`.

### task-svc

`issues`, `issue_comments`, `issue_attachments`, `issue_links`, `issue_activity`, `issue_status_history`, `issue_sequences`, `issue_watchers`, `worklogs`.

### time-svc

`work_sessions`, `work_session_breaks`, `task_sessions`, `leave_requests`, `shifts`, `shift_assignments`, `holiday_calendars`, `attendance_disputes`, `attendance_dispute_audits`, `location_policies`, `work_mode_policies`, `session_reconciliation_logs`.

### admin-svc

`monitoring_policies`, `audit_logs`, `agent_versions`, `policy_acknowledgements`, `system_settings`.

### agent-svc

`agent_installations`, `activity_logs`, `app_classifications`.

### screenshot-svc

`screenshots`.

### report-svc

`productivity_reports`, `productivity_targets`, `app_usage_summaries`, `report_exports`, `kpi_thresholds`, `kpi_alerts`, `dashboard_widgets`, `saved_views`, `standup_summaries`.

### notif-svc

`notifications`, `notification_preferences`, `webhooks`, `webhook_deliveries`.

### comm-svc

`channels`, `channel_members`, `messages`, `message_attachments`, `voice_rooms`, `voice_participants`.

### notion-svc

`pages`, `blocks`, `page_collaborators`, `page_comments`, `page_share_links`.

### meeting-svc

`meetings`, `meeting_participants`.

### billing-svc

`plans`, `plan_features`, `plan_pricing`, `plan_offers`, `features`, `org_subscriptions`, `org_addon_purchases`, `org_feature_overrides`, `org_usage_snapshots`, `enterprise_licenses`, `billing_events`.

### platform-svc

`platform_operators`, `platform_refresh_tokens`, `platform_audit_events`.

### support-svc

`support_tickets`, `support_ticket_messages`.

### compliance-svc

`compliance_jobs`.

---

## 4. Logical Relationships (cross-DB)

| From | To | Link |
|------|----|------|
| `users.id` / auth identity | `auth_users` | Linked identity model (multi-org memberships) |
| Almost all domain tables | `organizations.id` | `organization_id` |
| Tasks | Projects | `project_id` |
| Screenshots / activity | Users & sessions | `user_id`, session refs |
| Billing subscription | Organization | org subscription rows |

Exact multi-org identity linking (`auth_user_id`) is described in `docs/api/36-multi-org-login.md`.

---

## 5. Migrations and Operations

| Command | Purpose |
|---------|---------|
| `pnpm migrate:all` | Run all service migrations |
| `pnpm migration:run:<svc>` | Single service |
| `pnpm migration:revert:<svc>` | Revert last migration |
| `pnpm db:reset:local` | Reset local databases (destructive) |

Avoid `DATABASE_SYNC=true` in shared or production environments.

---

## 6. Object Storage (non-SQL)

Binary artifacts (screenshots, attachments, GDPR export zips) are stored in MinIO/S3. Databases hold metadata and keys/URLs, not necessarily the full binary payload.

---

## 7. Related Documents

- `docs/database-schema-reference.md`
- [USER_GUIDE.md](./USER_GUIDE.md)
- [INSTALLATION_GUIDE.md](./INSTALLATION_GUIDE.md)
- `docs/compliance/data-deletion-matrix.md`

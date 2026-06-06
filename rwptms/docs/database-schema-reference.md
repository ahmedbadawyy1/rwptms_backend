# Database schema reference

This document describes **PostgreSQL tables** as defined by **TypeORM entities** in this repo. RWPTMS uses **one database per microservice**; there are **no foreign keys across databases**—only matching **UUID** values (e.g. `user_id`, `organization_id`, `project_id`).

| Service        | Typical env URL        | Entity folder                          |
|----------------|------------------------|----------------------------------------|
| auth-svc       | `AUTH_DB_URL`          | `apps/auth-svc/src/entities/`          |
| user-svc       | `USERS_DB_URL`         | `apps/user-svc/src/entities/`          |
| project-svc    | `PROJECTS_DB_URL`      | `apps/project-svc/src/entities/`       |
| task-svc       | `TASKS_DB_URL`         | `apps/task-svc/src/entities/`          |
| time-svc       | `TIME_DB_URL`          | `apps/time-svc/src/entities/`          |
| agent-svc      | `AGENT_DB_URL`         | `apps/agent-svc/src/entities/`         |
| screenshot-svc | `SCREENSHOTS_DB_URL`   | `apps/screenshot-svc/src/entities/`    |
| report-svc     | `REPORTS_DB_URL`       | `apps/report-svc/src/entities/`        |
| notif-svc      | `NOTIF_DB_URL`         | `apps/notif-svc/src/entities/`         |
| admin-svc      | `ADMIN_DB_URL`         | `apps/admin-svc/src/entities/`         |
| comm-svc       | `COMM_DB_URL`          | `apps/comm-svc/src/entities/`          |

**Legend**

- **PK** — primary key  
- **FK** — foreign key *inside the same database* (TypeORM relation)  
- **Ref** — logical reference to an ID in another service (no DB-level FK)  
- Types use PostgreSQL-oriented names (`timestamptz`, `uuid`, `jsonb`, etc.)

---

## auth-svc (`rwptms_auth`)

### `auth_users`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK, generated |
| `email` | varchar | unique |
| `password_hash` | varchar | |
| `status` | varchar(20) | e.g. active, invited, suspended |
| `mfa_enabled` | boolean | default false |
| `mfa_secret` | varchar | nullable (legacy column; MFA secrets may also live in `mfa_secrets`) |
| `failed_login_attempts` | int | default 0 |
| `locked_until` | timestamptz | nullable |
| `last_login_at` | timestamptz | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

**Relations (same DB):** one-to-many → `refresh_tokens`, `mfa_secrets`, `password_reset_tokens`.

**Logical refs:** `id` matches `users.id` in user-svc.

### `refresh_tokens`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | FK → `auth_users.id` (CASCADE delete) |
| `token_hash` | varchar | unique |
| `expires_at` | timestamptz | |
| `revoked_at` | timestamptz | nullable |
| `ip_address` | varchar(45) | nullable |
| `user_agent` | text | nullable |
| `created_at` | timestamptz | |

### `mfa_secrets`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | unique, FK → `auth_users.id` (CASCADE) |
| `encrypted_secret` | varchar | |
| `backup_codes` | jsonb | default `[]` |
| `created_at` | timestamptz | |

### `password_reset_tokens`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | FK → `auth_users.id` (CASCADE) |
| `token_hash` | varchar | unique |
| `expires_at` | timestamptz | |
| `used_at` | timestamptz | nullable |
| `ip_address` | varchar(45) | nullable |
| `created_at` | timestamptz | |

### `invitation_tokens`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `token_hash` | varchar | unique |
| `org_id` | uuid | **Ref** to organization (user-svc); no FK |
| `email` | varchar | |
| `role` | varchar(20) | |
| `expires_at` | timestamptz | |
| `created_at` | timestamptz | |

---

## user-svc (`rwptms_users`)

### `organizations`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `name` | varchar(255) | |
| `slug` | varchar(255) | unique |
| `logo_url` | varchar(512) | nullable |
| `plan` | varchar(50) | default starter |
| `max_users` | int | |
| `timezone` | varchar(50) | |
| `work_start_time` | time | |
| `work_end_time` | time | |
| `work_days` | varchar(50) | e.g. `1,2,3,4,5` |
| `is_active` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `users`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK (same as `auth_users.id` when linked) |
| `organization_id` | uuid | FK → `organizations.id` (CASCADE) |
| `email` | varchar(255) | unique per org |
| `first_name` | varchar(255) | |
| `last_name` | varchar(255) | |
| `avatar_url` | varchar(512) | nullable |
| `role` | varchar(20) | |
| `status` | varchar(20) | |
| `department` | varchar(255) | nullable |
| `job_title` | varchar(255) | nullable |
| `phone` | varchar(50) | nullable |
| `timezone` | varchar(50) | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `teams`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | FK → `organizations.id` (CASCADE) |
| `name` | varchar(255) | |
| `description` | text | nullable |
| `manager_id` | uuid | nullable, FK → `users.id` (SET NULL) |
| `color` | varchar(20) | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `team_members`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `team_id` | uuid | FK → `teams.id` (CASCADE) |
| `user_id` | uuid | FK → `users.id` (CASCADE) |
| `joined_at` | timestamptz | |

Unique (`team_id`, `user_id`).

---

## project-svc (`rwptms_projects`)

### `projects`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | **Ref** to `organizations.id` |
| `name` | varchar(150) | |
| `key` | varchar(10) | unique issue prefix |
| `description` | text | nullable |
| `type` | varchar(20) | |
| `lead_id` | uuid | nullable **Ref** user |
| `icon_url` | varchar(500) | nullable |
| `color` | varchar(7) | |
| `is_private` | boolean | |
| `status` | varchar(20) | |
| `created_by` | uuid | **Ref** user |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |
| `workflow_config` | jsonb | nullable |

**Relations:** one-to-one `project_key_sequences`; one-to-many `project_boards`.

### `project_key_sequences`

| Column | Type | Notes |
|--------|------|--------|
| `project_id` | uuid | PK, FK → `projects.id` (CASCADE) |
| `last_issue_number` | int | |

### `project_boards`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `name` | varchar(120) | |
| `is_default` | boolean | |
| `workflow_id` | uuid | nullable, FK → `workflows.id` (SET NULL) |
| `type` | varchar(20) | |
| `columns` | jsonb | default `[]` |
| `swimlane_type` | varchar(50) | nullable |
| `wip_limits` | jsonb | nullable |
| `board_filter` | jsonb | nullable |

### `workflows`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | **Ref** project |
| `name` | varchar(120) | |
| `is_default` | boolean | |
| `config_v2` | jsonb | |
| `created_at` | timestamptz | |

### `project_members`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `user_id` | uuid | **Ref** user |
| `role` | varchar(30) | |
| `joined_at` | timestamptz | |

Unique (`project_id`, `user_id`).

### `project_teams`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `team_id` | uuid | **Ref** team (user-svc) |

Unique (`project_id`, `team_id`).

### `project_labels`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `name` | varchar(100) | |
| `color` | varchar(7) | nullable |
| `created_at` | timestamptz | |

Unique (`project_id`, `name`).

### `project_versions`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `name` | varchar(150) | |
| `description` | text | nullable |
| `release_date` | date | nullable |
| `status` | varchar(30) | |
| `created_at` | timestamptz | |

### `kanban_columns`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `board_id` | uuid | nullable |
| `name` | varchar(100) | |
| `position` | int | |
| `color` | varchar(20) | nullable |
| `is_done_col` | boolean | |
| `mapped_status_ids` | text[] | default `{}` |

Unique (`board_id`, `position`).

### `sprints`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `name` | varchar(100) | |
| `goal` | text | nullable |
| `status` | varchar(20) | |
| `start_date` | date | nullable |
| `end_date` | date | nullable |
| `started_at` | timestamptz | nullable |
| `completed_at` | timestamptz | nullable |
| `is_archived` | boolean | |
| `archived_at` | timestamptz | nullable |
| `velocity` | int | nullable |
| `capacity` | int | nullable |
| `created_by` | uuid | **Ref** user |
| `created_at` | timestamptz | |

### `sprint_snapshots`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `sprint_id` | uuid | FK → `sprints.id` (CASCADE) |
| `project_id` | uuid | **Ref** project |
| `payload` | jsonb | |
| `created_at` | timestamptz | |

### `automation_rules`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | FK → `projects.id` (CASCADE) |
| `name` | varchar(200) | |
| `trigger_type` | varchar(64) | |
| `trigger_config` | jsonb | |
| `condition_type` | varchar(64) | |
| `condition_config` | jsonb | |
| `action_type` | varchar(64) | |
| `action_config` | jsonb | |
| `is_active` | boolean | |
| `template_key` | varchar(64) | nullable, unique per project |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

---

## task-svc (`rwptms_tasks`)

### `issue_sequences`

| Column | Type | Notes |
|--------|------|--------|
| `project_id` | uuid | PK; **Ref** `projects.id` (cross-DB) |
| `last_number` | int | |

### `issues`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `project_id` | uuid | **Ref** project |
| `organization_id` | uuid | **Ref** organization |
| `key` | varchar(20) | unique (e.g. RWPT-1) |
| `title` | varchar(255) | |
| `description` | text | nullable |
| `issue_type` | varchar(20) | |
| `status` | varchar(50) | |
| `priority` | varchar(20) | |
| `assignee_id` | uuid | nullable **Ref** user |
| `reporter_id` | uuid | **Ref** user |
| `epic_id` | uuid | nullable **Ref** issue |
| `version_id` | uuid | nullable **Ref** `project_versions` |
| `parent_id` | uuid | nullable **Ref** issue |
| `sprint_id` | uuid | nullable **Ref** sprint |
| `story_points` | smallint | nullable |
| `original_est` | int | |
| `remaining_est` | int | |
| `time_logged` | int | |
| `rank` | varchar(64) | |
| `due_date` | date | nullable |
| `labels` | text[] | |
| `custom_fields` | jsonb | |
| `started_at` | timestamptz | nullable |
| `completed_at` | timestamptz | nullable |
| `resolution` | varchar(50) | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |
| `created_by` | uuid | **Ref** user |
| `deleted_at` | timestamptz | nullable (soft delete) |

**Relations:** one-to-many `issue_comments`, `issue_attachments`; self-refs and sprint/version are **logical** only.

### `issue_activity`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `issue_id` | uuid | FK → `issues.id` (CASCADE) |
| `actor_user_id` | uuid | **Ref** user |
| `action` | varchar(64) | |
| `payload` | jsonb | |
| `created_at` | timestamptz | |

### `issue_comments`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `issue_id` | uuid | FK → `issues.id` (CASCADE) |
| `user_id` | uuid | **Ref** user |
| `content` | text | |
| `is_edited` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `issue_attachments`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `issue_id` | uuid | FK → `issues.id` (CASCADE) |
| `user_id` | uuid | **Ref** user |
| `file_name` | varchar(255) | |
| `file_size` | bigint | nullable |
| `file_type` | varchar(100) | nullable |
| `storage_path` | varchar(500) | nullable |
| `created_at` | timestamptz | |

### `issue_links`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `source_id` | uuid | FK → `issues.id` (CASCADE) |
| `target_id` | uuid | FK → `issues.id` (CASCADE) |
| `link_type` | varchar(30) | |
| `created_by` | uuid | **Ref** user |
| `created_at` | timestamptz | |

Unique (`source_id`, `target_id`, `link_type`).

### `issue_watchers`

| Column | Type | Notes |
|--------|------|--------|
| `issue_id` | uuid | PK, FK → `issues.id` (CASCADE) |
| `user_id` | uuid | PK, **Ref** user |

Composite primary key (`issue_id`, `user_id`).

### `issue_status_history`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `issue_id` | uuid | FK → `issues.id` (CASCADE) |
| `from_status` | varchar(50) | nullable |
| `to_status` | varchar(50) | |
| `transition_note` | text | nullable |
| `changed_by` | uuid | **Ref** user |
| `changed_at` | timestamptz | |

### `worklogs`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `issue_id` | uuid | FK → `issues.id` (CASCADE) |
| `user_id` | uuid | **Ref** user |
| `time_spent` | int | |
| `logged_date` | date | |
| `comment` | text | nullable |
| `source` | varchar(20) | |
| `created_at` | timestamptz | |

---

## time-svc (`rwptms_time`)

### `work_sessions`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | **Ref** user |
| `organization_id` | uuid | **Ref** organization |
| `status` | varchar(20) | active, on_break, completed |
| `checked_in_at` | timestamptz | |
| `checked_out_at` | timestamptz | nullable |
| `effective_start_time` | timestamptz | nullable |
| `effective_end_time` | timestamptz | nullable |
| `total_secs` | int | nullable |
| `active_secs` | int | nullable |
| `idle_secs` | int | nullable |
| `effective_work_secs` | int | nullable |
| `effective_active_secs` | int | nullable |
| `effective_idle_secs` | int | nullable |
| `overtime_seconds` | int | nullable |
| `idle_overtime_seconds` | int | nullable |
| `net_overtime_seconds` | int | nullable |
| `productivity_pct` | decimal(5,2) | nullable |
| `date` | date | |
| `shift_id` | uuid | nullable **Ref** `shifts` |
| `shift_name` … `shift_end_local` | varchar | nullable |
| `expected_shift_secs` | int | nullable |
| `is_late`, `left_early`, `auto_checkout` | boolean | |
| `check_in_lat` … `check_out_lng` | decimal(10,7) | nullable |
| `location_validation_status` | varchar(20) | nullable |
| `location_override_by` | uuid | nullable |
| `location_override_reason` | text | nullable |
| `ip_address` | varchar(45) | nullable |
| `agent_version` | varchar(50) | nullable |
| `created_at` | timestamptz | |

**Relations:** one-to-many `work_session_breaks`.

### `work_session_breaks`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `work_session_id` | uuid | FK → `work_sessions.id` (CASCADE) |
| `break_type` | varchar(20) | |
| `started_at` | timestamptz | |
| `ended_at` | timestamptz | nullable |
| `duration_secs` | int | nullable |
| `created_at` | timestamptz | |

### `task_sessions`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `task_id` | uuid | **Ref** issue |
| `user_id` | uuid | **Ref** user |
| `status` | varchar(20) | |
| `started_at` | timestamptz | |
| `paused_at` | timestamptz | nullable |
| `ended_at` | timestamptz | nullable |
| `duration_secs` | int | nullable |
| `accumulated_secs` | int | |
| `notes` | text | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `shifts`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | **Ref** organization |
| `name` | varchar(120) | |
| `start_time` | varchar(5) | |
| `end_time` | varchar(5) | |
| `timezone` | varchar(64) | |
| `expected_hours` | decimal(5,2) | |
| `grace_period_mins` | int | |
| `is_active` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `shift_assignments`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `shift_id` | uuid | **Ref** `shifts.id` (same DB; no FK in entity) |
| `user_id` | uuid | nullable **Ref** user |
| `team_id` | uuid | nullable **Ref** team |
| `start_date` | date | nullable |
| `end_date` | date | nullable |
| `is_active` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `leave_requests`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `user_id` | uuid | |
| `start_date` | date | |
| `end_date` | date | |
| `type` | varchar(20) | |
| `status` | varchar(20) | |
| `daily_fraction` | decimal(4,2) | |
| `reason` | text | nullable | Employee submission; immutable after create |
| `manager_note` | text | nullable | Manager/admin review note |
| `approved_by` | uuid | nullable |
| `approved_at` | timestamptz | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `holiday_calendar`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `date` | date | |
| `name` | varchar(120) | |
| `region` | varchar(80) | nullable |
| `is_working_day` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

Unique (`organization_id`, `date`, `region`).

### `location_policies`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `name` | varchar(120) | |
| `user_id` | uuid | nullable |
| `team_id` | uuid | nullable |
| `allowed_location_lat` | decimal(10,7) | |
| `allowed_location_lng` | decimal(10,7) | |
| `allowed_radius_km` | decimal(8,3) | |
| `enforce_on_checkin` | boolean | |
| `enforce_on_checkout` | boolean | |
| `is_active` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `work_mode_policies`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `name` | varchar(120) | |
| `mode` | varchar(20) | office, remote, hybrid |
| `user_id` | uuid | nullable |
| `team_id` | uuid | nullable |
| `strict_location` | boolean | |
| `strict_tracking` | boolean | |
| `is_active` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `attendance_disputes`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `user_id` | uuid | |
| `work_session_id` | uuid | nullable |
| `date` | date | |
| `category` | varchar(60) | |
| `reason` | text | |
| `status` | varchar(20) | |
| `manager_note` | text | nullable |
| `reviewed_by` | uuid | nullable |
| `reviewed_at` | timestamptz | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `attendance_dispute_audit`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `dispute_id` | uuid | **Ref** dispute (no FK in entity) |
| `actor_user_id` | uuid | |
| `action` | varchar(40) | |
| `payload` | jsonb | |
| `created_at` | timestamptz | |

### `session_reconciliation_logs`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `user_id` | uuid | |
| `work_session_id` | uuid | nullable |
| `sync_started_at` | timestamptz | nullable |
| `sync_ended_at` | timestamptz | nullable |
| `records_count` | int | |
| `status` | varchar(30) | |
| `conflict_reason` | text | nullable |
| `client_clock_drift_ms` | int | nullable |
| `payload` | jsonb | |
| `created_at` | timestamptz | |

---

## agent-svc (`rwptms_agent`)

### `activity_logs`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | |
| `work_session_id` | uuid | nullable **Ref** time-svc |
| `organization_id` | uuid | |
| `app_name` | varchar(255) | |
| `window_title` | varchar(500) | nullable |
| `active_tab_url` | varchar(2048) | nullable |
| `activity_type` | varchar(20) | active, idle |
| `app_category` | varchar(30) | |
| `started_at` | timestamptz | |
| `ended_at` | timestamptz | nullable |
| `duration_secs` | int | nullable |
| `recorded_at` | timestamptz | |
| `created_at` | timestamptz | |

Unique (`user_id`, `app_name`, `started_at`).

### `agent_installations`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | |
| `organization_id` | uuid | |
| `platform` | varchar(20) | windows, macos, linux (check constraint) |
| `agent_version` | varchar(50) | nullable |
| `hostname` | varchar(255) | |
| `first_seen_at` | timestamptz | |
| `last_seen_at` | timestamptz | |
| `is_active` | boolean | |
| `signing_key_hash` | varchar(255) | nullable |
| `created_at` | timestamptz | |

### `app_classifications`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | nullable |
| `app_name` | varchar(255) | |
| `match_pattern` | varchar(255) | nullable |
| `category` | varchar(30) | |
| `is_global` | boolean | |
| `created_by` | uuid | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

Unique (`organization_id`, `app_name`).

---

## screenshot-svc (`rwptms_screenshots`)

### `screenshots`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | |
| `work_session_id` | uuid | nullable |
| `organization_id` | uuid | |
| `status` | varchar(20) | |
| `storage_path` | varchar(512) | nullable |
| `file_size` | bigint | nullable |
| `thumbnail_path` | varchar(512) | nullable |
| `checksum` | varchar(64) | nullable |
| `captured_at` | timestamptz | |
| `uploaded_at` | timestamptz | nullable |
| `retention_days` | int | |
| `expires_at` | timestamptz | nullable |
| `created_at` | timestamptz | |

---

## report-svc (`rwptms_reports`)

### `productivity_reports`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | |
| `organization_id` | uuid | |
| `report_date` | date | |
| `period` | varchar(20) | day, week, month |
| `total_work_secs` | int | |
| `active_secs` | int | |
| `idle_secs` | int | |
| `effective_work_secs` | int | |
| `focus_secs` | int | |
| `expected_shift_secs` | int | |
| `overtime_secs` | int | |
| `net_overtime_secs` | int | |
| `productivity_pct` | decimal(5,2) | nullable |
| `raw_productivity_score` | decimal(5,2) | nullable |
| `policy_adjusted_productivity_score` | decimal(5,2) | nullable |
| `active_ratio` | decimal(7,4) | nullable |
| `focus_ratio` | decimal(7,4) | nullable |
| `task_efficiency_ratio` | decimal(7,4) | nullable |
| `idle_penalty` | decimal(7,4) | nullable |
| `tasks_started` | int | |
| `tasks_completed` | int | |
| `tasks_overdue` | int | |
| `story_points_completed` | decimal(10,2) | |
| `expected_story_points` | decimal(10,2) | |
| `estimated_hours` | decimal(10,2) | |
| `actual_hours` | decimal(10,2) | |
| `efficiency_pct` | decimal(5,2) | nullable |
| `top_app` | varchar(255) | nullable |
| `productive_app_pct` | decimal(5,2) | nullable |
| `distracting_app_pct` | decimal(5,2) | nullable |
| `attendance_status` | varchar(30) | |
| `is_late` | boolean | |
| `left_early` | boolean | |
| `is_holiday` | boolean | |
| `is_on_leave` | boolean | |
| `score_confidence` | varchar(12) | low / medium / high |
| `confidence_reasons` | jsonb | string array default `[]` |
| `policy_snapshot` | jsonb | |
| `fairness_flags` | jsonb | string array default `[]` |
| `requires_human_review` | boolean | |
| `generated_at` | timestamptz | |
| `created_at` | timestamptz | |

Unique (`user_id`, `report_date`).

### `app_usage_summaries`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | |
| `report_date` | date | |
| `app_name` | varchar(255) | |
| `app_category` | varchar(30) | nullable |
| `total_secs` | int | |
| `pct_of_day` | decimal(5,2) | nullable |
| `generated_at` | timestamptz | |
| `created_at` | timestamptz | |

Unique (`user_id`, `report_date`, `app_name`).

### `kpi_thresholds`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `metric_name` | varchar(100) | |
| `warning_threshold` | decimal(12,4) | nullable |
| `critical_threshold` | decimal(12,4) | nullable |
| `alert_manager` | boolean | |
| `alert_employee` | boolean | |
| `is_active` | boolean | |
| `created_at` | timestamptz | |

### `kpi_alerts`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `user_id` | uuid | |
| `threshold_id` | uuid | **Ref** `kpi_thresholds.id` |
| `metric_name` | varchar(100) | |
| `metric_value` | decimal(12,4) | |
| `severity` | varchar(20) | |
| `triggered_at` | timestamptz | |
| `resolved_at` | timestamptz | nullable |
| `is_resolved` | boolean | |
| `created_at` | timestamptz | |

### `productivity_targets`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `user_id` | uuid | nullable |
| `team_id` | uuid | nullable |
| `period` | varchar(20) | day, week |
| `expected_story_points` | decimal(10,2) | nullable |
| `expected_tasks` | int | nullable |
| `effective_from` | date | nullable |
| `effective_to` | date | nullable |
| `is_active` | boolean | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `report_exports`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `requested_by` | uuid | |
| `report_type` | varchar(50) | |
| `format` | varchar(10) | pdf, csv |
| `parameters` | jsonb | nullable |
| `status` | varchar(20) | |
| `file_path` | varchar(512) | nullable |
| `file_size` | bigint | nullable |
| `generated_at` | timestamptz | nullable |
| `expires_at` | timestamptz | nullable |
| `created_at` | timestamptz | |

---

## notif-svc (`rwptms_notif`)

### `notifications`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | |
| `organization_id` | uuid | |
| `type` | varchar(50) | |
| `status` | varchar(20) | |
| `title` | varchar(255) | |
| `body` | text | nullable |
| `reference_type` | varchar(100) | nullable |
| `reference_id` | uuid | nullable |
| `created_at` | timestamptz | |
| `read_at` | timestamptz | nullable |

### `notification_preferences`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | unique |
| `email_enabled` | boolean | |
| `in_app_enabled` | boolean | |
| `task_overdue` … `daily_summary` | boolean | per-type toggles |
| `chat_messages` | boolean | |
| `dm_messages` | boolean | |
| `updated_at` | timestamptz | |

### `webhooks`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `name` | varchar(255) | |
| `url` | varchar(1000) | |
| `secret` | varchar(255) | |
| `events` | simple-array (text) | |
| `is_active` | boolean | |
| `created_by` | uuid | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

**Relations:** one-to-many `webhook_deliveries`.

### `webhook_deliveries`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `webhook_id` | uuid | FK → `webhooks.id` (CASCADE) |
| `event` | varchar(100) | |
| `payload` | jsonb | |
| `http_status` | int | nullable |
| `response_body` | text | nullable |
| `attempt_count` | int | |
| `next_retry_at` | timestamptz | nullable |
| `delivered_at` | timestamptz | nullable |
| `created_at` | timestamptz | |

---

## admin-svc (`rwptms_admin`)

### `system_settings`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `key` | varchar(200) | unique |
| `value` | text | nullable |
| `description` | text | nullable |
| `updated_by` | uuid | nullable |
| `updated_at` | timestamptz | |

### `audit_logs`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `user_id` | uuid | nullable |
| `action` | varchar(100) | |
| `resource_type` | varchar(100) | |
| `resource_id` | uuid | nullable |
| `old_values` | jsonb | nullable |
| `new_values` | jsonb | nullable |
| `ip_address` | varchar(45) | nullable |
| `user_agent` | text | nullable |
| `performed_at` | timestamptz | |

### `agent_versions`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `version` | varchar(50) | unique |
| `platform` | varchar(20) | windows, macos, linux, all (check) |
| `release_notes` | text | nullable |
| `download_url` | varchar(512) | nullable |
| `checksum` | varchar(255) | nullable |
| `is_mandatory` | boolean | |
| `released_at` | timestamptz | |

### `monitoring_policies`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | unique |
| `screenshots_enabled` | boolean | |
| `screenshot_interval_mins` | int | check 1–60 |
| `screenshot_retention_days` | int | check 7–365 |
| `idle_threshold_mins` | int | check 1–30 |
| `track_window_titles` | boolean | |
| `employees_can_view_own` | boolean | |
| `policy_version` | int | |
| `policy_acknowledged_at` | timestamptz | nullable |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |

### `policy_acknowledgements`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `user_id` | uuid | |
| `organization_id` | uuid | |
| `policy_version` | int | |
| `acknowledged_at` | timestamptz | |
| `ip_address` | varchar(45) | nullable |

Unique (`user_id`, `organization_id`).

---

## comm-svc (`rwptms_comm`)

### `channels`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `organization_id` | uuid | |
| `name` | varchar(80) | |
| `slug` | varchar(80) | unique per org |
| `description` | text | nullable |
| `type` | varchar(20) | general, team, direct, custom |
| `team_id` | uuid | nullable **Ref** team |
| `is_readonly` | boolean | |
| `is_archived` | boolean | |
| `created_by` | uuid | |
| `created_at` | timestamptz | |
| `updated_at` | timestamptz | |
| `ended_at` | timestamptz | nullable |

### `channel_members`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `channel_id` | uuid | **Ref** channel (no FK in entity) |
| `user_id` | uuid | |
| `role` | varchar(20) | |
| `last_read_at` | timestamptz | nullable |
| `is_muted` | boolean | |
| `joined_at` | timestamptz | |

Unique (`channel_id`, `user_id`).

### `messages`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `channel_id` | uuid | |
| `user_id` | uuid | |
| `organization_id` | uuid | |
| `content` | text | nullable |
| `content_type` | varchar(20) | text, system, file |
| `parent_id` | uuid | nullable **Ref** message (thread) |
| `is_edited` | boolean | |
| `is_deleted` | boolean | |
| `reactions` | jsonb | |
| `mentions` | uuid[] | nullable |
| `is_pinned` | boolean | |
| `created_at` | timestamptz | |
| `edited_at` | timestamptz | nullable |

### `message_attachments`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `message_id` | uuid | **Ref** message (no FK in entity) |
| `file_name` | varchar(255) | |
| `file_size` | bigint | nullable |
| `file_type` | varchar(100) | nullable |
| `storage_path` | varchar(500) | nullable |
| `thumbnail` | varchar(500) | nullable |
| `created_at` | timestamptz | |

### `voice_rooms`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `channel_id` | uuid | |
| `organization_id` | uuid | |
| `name` | varchar(80) | |
| `livekit_room` | varchar(120) | unique, nullable |
| `is_active` | boolean | |
| `max_participants` | int | |
| `created_by` | uuid | |
| `created_at` | timestamptz | |
| `ended_at` | timestamptz | nullable |

### `voice_participants`

| Column | Type | Notes |
|--------|------|--------|
| `id` | uuid | PK |
| `room_id` | uuid | **Ref** `voice_rooms.id` |
| `user_id` | uuid | |
| `joined_at` | timestamptz | |
| `left_at` | timestamptz | nullable |
| `is_muted` | boolean | |
| `is_video` | boolean | |
| `is_screen_sharing` | boolean | |

---

## Cross-service identity model (logical)

```text
organizations (user-svc)
    └── users.id  ←→  auth_users.id (same UUID when account is linked)
    └── teams → referenced by project_teams.team_id, shift_assignments, etc.

projects (project-svc)
    └── issues (task-svc) via project_id
    └── issue_sequences.project_id ↔ project_key_sequences (separate counters)

work_sessions (time-svc)
    └── activity_logs.work_session_id (agent)
    └── screenshots.work_session_id (screenshot)
```

When **migrations** add or rename columns, this document may drift until updated—compare with the corresponding `*.entity.ts` file.

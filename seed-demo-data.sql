-- =============================================================================
-- RWPTMS demo seed data (PostgreSQL)
-- =============================================================================
-- HOW TO APPLY (recommended)
--   1. Start Postgres (e.g. `make up` from rwptms/) and run migrations: `pnpm migrate:all`
--   2. Set all *_DB_URL values in rwptms/.env (see .env.example)
--   3. From the backend/ folder run:  ./scripts/run-seed-demo-data.sh
--      That script splits this file by section and runs each part against the correct DB.
--   4. Optional ~30-day demo bulk (time, agent, screenshots, reports, tasks, notif, comm):
--      seed-demo-data-month-extension.sql — applied automatically after this file when it
--      exists next to the script. Use SKIP_MONTH_EXTENSION=1 to skip, or MONTH_SQL=… to
--      point at a different file.
--
-- MANUAL: run each numbered section below with psql against the database named in the
-- section header (see rwptms/docs/database-schema-reference.md).
--
-- UUIDs must be valid PostgreSQL uuid values: each group uses only hexadecimal digits
-- (0-9, a-f). Mnemonic-looking ids like k0000001… were normalized to de000001… style ids.
--
-- IDs are fixed so auth ↔ user-svc ↔ other services stay aligned.
--
-- Core identity (from your API samples):
--   organization_id  = dc7357f8-527f-4603-af9d-64f351437528  (Acme Inc)
--   admin user_id      = 121da8a1-759e-475d-8974-1c3b09e7eab1  (Jane Doe / admin@acme.com)
--
-- Password for all auth_users rows: plain text "password" (eight letters, all lowercase)
--   bcrypt cost 12 — matches apps/auth-svc PasswordService (BCRYPT_ROUNDS = 12)
--   $2b$12$yqeuzVQt.l4jhjZrt3YIzOSBb3kX8Vh3Jkc5PSYN1eg/OR/7Pk5vG
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) user-svc  —  database: rwptms_users  (USERS_DB_URL)
--    Order: organizations → users → teams → team_members
-- -----------------------------------------------------------------------------

INSERT INTO organizations (
  id, name, slug, logo_url, plan, max_users, timezone,
  work_start_time, work_end_time, work_days, is_active, created_at, updated_at
) VALUES (
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Acme Inc',
  'acme-inc',
  NULL,
  'starter',
  10,
  'Africa/Cairo',
  '09:00:00',
  '17:00:00',
  '1,2,3,4,5',
  TRUE,
  '2026-04-16T15:53:16.612Z',
  '2026-04-16T15:53:16.612Z'
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  slug = EXCLUDED.slug,
  updated_at = EXCLUDED.updated_at;

-- Admin (org_admin)
INSERT INTO users (
  id, organization_id, email, first_name, last_name, avatar_url,
  role, status, department, job_title, phone, timezone, created_at, updated_at
) VALUES (
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'admin@acme.com',
  'Jane',
  'Doe',
  NULL,
  'org_admin',
  'active',
  NULL,
  NULL,
  NULL,
  'Africa/Cairo',
  '2026-04-16T15:53:16.627Z',
  '2026-04-16T15:53:16.627Z'
)
ON CONFLICT (id) DO UPDATE SET
  email = EXCLUDED.email,
  first_name = EXCLUDED.first_name,
  last_name = EXCLUDED.last_name,
  updated_at = EXCLUDED.updated_at;

-- Extra members (created after org + admin exist)
INSERT INTO users (
  id, organization_id, email, first_name, last_name, avatar_url,
  role, status, department, job_title, phone, timezone, created_at, updated_at
) VALUES
(
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'omar.hassan@acme.com',
  'Omar',
  'Hassan',
  NULL,
  'member',
  'active',
  'Engineering',
  'Senior Developer',
  '+201012345678',
  'Africa/Cairo',
  '2026-04-17T10:00:00.000Z',
  '2026-04-17T10:00:00.000Z'
),
(
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'sara.mahmoud@acme.com',
  'Sara',
  'Mahmoud',
  NULL,
  'member',
  'active',
  'Design',
  'Product Designer',
  '+201098765432',
  'Africa/Cairo',
  '2026-04-17T10:05:00.000Z',
  '2026-04-17T10:05:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO teams (
  id, organization_id, name, description, manager_id, color, created_at, updated_at
) VALUES
(
  'f1e2d3c4-b5a6-4789-8123-456789abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Engineering',
  'Product and platform engineering',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '#2563EB',
  '2026-04-17T10:10:00.000Z',
  '2026-04-17T10:10:00.000Z'
),
(
  'a1b2c3d4-e5f6-4789-8123-456789abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Design',
  'UX and visual design',
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  '#DB2777',
  '2026-04-17T10:11:00.000Z',
  '2026-04-17T10:11:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES
('c0ffee01-0001-4001-8001-000000000001', 'f1e2d3c4-b5a6-4789-8123-456789abcdef', '121da8a1-759e-475d-8974-1c3b09e7eab1', '2026-04-17T10:12:00.000Z'),
('c0ffee01-0001-4001-8001-000000000002', 'f1e2d3c4-b5a6-4789-8123-456789abcdef', '3ad4e5f6-a5b6-4678-8012-345678abcdef', '2026-04-17T10:12:00.000Z'),
('c0ffee01-0001-4001-8001-000000000003', 'a1b2c3d4-e5f6-4789-8123-456789abcdef', '4be5f6a7-b6c7-4789-8123-456789abcdef', '2026-04-17T10:13:00.000Z'),
('c0ffee01-0001-4001-8001-000000000004', 'a1b2c3d4-e5f6-4789-8123-456789abcdef', '121da8a1-759e-475d-8974-1c3b09e7eab1', '2026-04-17T10:14:00.000Z')
ON CONFLICT (team_id, user_id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 2) auth-svc  —  database: rwptms_auth  (AUTH_DB_URL)
--    auth_users.id must match users.id for linked accounts.
-- -----------------------------------------------------------------------------

INSERT INTO auth_users (
  id, email, password_hash, status, mfa_enabled, mfa_secret,
  failed_login_attempts, locked_until, last_login_at, created_at, updated_at
) VALUES
(
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'admin@acme.com',
  '$2b$12$yqeuzVQt.l4jhjZrt3YIzOSBb3kX8Vh3Jkc5PSYN1eg/OR/7Pk5vG',
  'active',
  FALSE,
  NULL,
  0,
  NULL,
  '2026-04-16T16:00:00.000Z',
  '2026-04-16T15:53:16.627Z',
  '2026-04-16T15:53:16.627Z'
),
(
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'omar.hassan@acme.com',
  '$2b$12$yqeuzVQt.l4jhjZrt3YIzOSBb3kX8Vh3Jkc5PSYN1eg/OR/7Pk5vG',
  'active',
  FALSE,
  NULL,
  0,
  NULL,
  NULL,
  '2026-04-17T10:00:00.000Z',
  '2026-04-17T10:00:00.000Z'
),
(
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  'sara.mahmoud@acme.com',
  '$2b$12$yqeuzVQt.l4jhjZrt3YIzOSBb3kX8Vh3Jkc5PSYN1eg/OR/7Pk5vG',
  'active',
  FALSE,
  NULL,
  0,
  NULL,
  NULL,
  '2026-04-17T10:05:00.000Z',
  '2026-04-17T10:05:00.000Z'
)
ON CONFLICT (id) DO UPDATE SET
  email = EXCLUDED.email,
  password_hash = EXCLUDED.password_hash,
  updated_at = EXCLUDED.updated_at;


-- -----------------------------------------------------------------------------
-- 3) project-svc  —  database: rwptms_projects  (PROJECTS_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO projects (
  id, organization_id, name, key, description, type, lead_id, icon_url, color,
  is_private, status, created_by, created_at, updated_at, workflow_config
) VALUES (
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Mobile App',
  'ACME',
  'Customer-facing iOS and Android apps',
  'software',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  NULL,
  '#0EA5E9',
  FALSE,
  'active',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17T11:00:00.000Z',
  '2026-04-17T11:00:00.000Z',
  NULL
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO project_key_sequences (project_id, last_issue_number) VALUES
('b2c3d4e5-f6a7-4890-9234-567890abcdef', 3)
ON CONFLICT (project_id) DO UPDATE SET last_issue_number = EXCLUDED.last_issue_number;

INSERT INTO workflows (
  id, project_id, name, is_default, config_v2, created_at
) VALUES (
  'c3d4e5f6-a7b8-4901-0345-678901abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'Default workflow',
  TRUE,
  '{"states":["todo","in_progress","done"],"transitions":[]}'::jsonb,
  '2026-04-17T11:01:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO project_boards (
  id, project_id, name, is_default, workflow_id, type, columns, swimlane_type, wip_limits, board_filter
) VALUES (
  'd4e5f6a7-b8c9-4012-1456-789012abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'Sprint board',
  TRUE,
  'c3d4e5f6-a7b8-4901-0345-678901abcdef',
  'kanban',
  '[]'::jsonb,
  NULL,
  NULL,
  NULL
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO project_members (id, project_id, user_id, role, joined_at) VALUES
('d0000001-0001-4001-8001-000000000001', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', '121da8a1-759e-475d-8974-1c3b09e7eab1', 'admin', '2026-04-17T11:02:00.000Z'),
('d0000001-0001-4001-8001-000000000002', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', '3ad4e5f6-a5b6-4678-8012-345678abcdef', 'member', '2026-04-17T11:02:00.000Z'),
('d0000001-0001-4001-8001-000000000003', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', '4be5f6a7-b6c7-4789-8123-456789abcdef', 'member', '2026-04-17T11:02:00.000Z')
ON CONFLICT (project_id, user_id) DO NOTHING;

INSERT INTO project_teams (id, project_id, team_id) VALUES
('e0000001-0001-4001-8001-000000000001', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', 'f1e2d3c4-b5a6-4789-8123-456789abcdef')
ON CONFLICT (project_id, team_id) DO NOTHING;

INSERT INTO project_labels (id, project_id, name, color, created_at) VALUES
('f0000001-0001-4001-8001-000000000001', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', 'bug', '#EF4444', '2026-04-17T11:03:00.000Z'),
('f0000001-0001-4001-8001-000000000002', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', 'feature', '#22C55E', '2026-04-17T11:03:00.000Z')
ON CONFLICT (project_id, name) DO NOTHING;

INSERT INTO project_versions (id, project_id, name, description, release_date, status, created_at) VALUES (
  'e5f6a7b8-c9d0-4123-2567-890123abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  '1.0.0',
  'First production release',
  '2026-05-01',
  'unreleased',
  '2026-04-17T11:04:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO kanban_columns (
  id, project_id, board_id, name, position, color, is_done_col, mapped_status_ids
) VALUES
('de000001-0001-4001-8001-000000000001', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', 'd4e5f6a7-b8c9-4012-1456-789012abcdef', 'To Do', 0, '#94A3B8', FALSE, '{}'),
('de000002-0001-4001-8001-000000000002', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', 'd4e5f6a7-b8c9-4012-1456-789012abcdef', 'In Progress', 1, '#3B82F6', FALSE, '{}'),
('de000003-0001-4001-8001-000000000003', 'b2c3d4e5-f6a7-4890-9234-567890abcdef', 'd4e5f6a7-b8c9-4012-1456-789012abcdef', 'Done', 2, '#22C55E', TRUE, '{}')
ON CONFLICT (board_id, position) DO NOTHING;

INSERT INTO sprints (
  id, project_id, name, goal, status, start_date, end_date, started_at, completed_at,
  is_archived, archived_at, velocity, capacity, created_by, created_at
) VALUES (
  'f6a7b8c9-d0e1-4234-3678-901234abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'Sprint 12 — April',
  'Ship onboarding improvements',
  'active',
  '2026-04-14',
  '2026-04-27',
  '2026-04-14T09:00:00.000Z',
  NULL,
  FALSE,
  NULL,
  NULL,
  120,
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17T11:05:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO sprint_snapshots (id, sprint_id, project_id, payload, created_at) VALUES (
  'de000004-0001-4001-8001-000000000004',
  'f6a7b8c9-d0e1-4234-3678-901234abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  '{"issues":3,"completed":1}'::jsonb,
  '2026-04-17T11:06:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO automation_rules (
  id, project_id, name, trigger_type, trigger_config, condition_type, condition_config,
  action_type, action_config, is_active, template_key, created_at, updated_at
) VALUES (
  'a0000001-0001-4001-8001-000000000001',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'Notify on high priority',
  'issue_updated',
  '{"field":"priority"}'::jsonb,
  'always',
  '{}'::jsonb,
  'notify_assignee',
  '{}'::jsonb,
  TRUE,
  NULL,
  '2026-04-17T11:07:00.000Z',
  '2026-04-17T11:07:00.000Z'
)
ON CONFLICT (id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 4) task-svc  —  database: rwptms_tasks  (TASKS_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO issue_sequences (project_id, last_number) VALUES
('b2c3d4e5-f6a7-4890-9234-567890abcdef', 3)
ON CONFLICT (project_id) DO UPDATE SET last_number = EXCLUDED.last_number;

INSERT INTO issues (
  id, project_id, organization_id, key, title, description, issue_type, status, priority,
  assignee_id, reporter_id, epic_id, version_id, parent_id, sprint_id,
  story_points, original_est, remaining_est, time_logged, rank, due_date, labels, custom_fields,
  started_at, completed_at, resolution, created_at, updated_at, created_by, deleted_at
) VALUES
(
  '07a8b9c0-d1e2-4345-4789-012345abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'ACME-1',
  'Implement push notifications',
  'FCM/APNs integration for order status updates',
  'story',
  'in_progress',
  'high',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  NULL,
  'e5f6a7b8-c9d0-4123-2567-890123abcdef',
  NULL,
  'f6a7b8c9-d0e1-4234-3678-901234abcdef',
  5,
  480,
  240,
  120,
  'rank-001',
  '2026-04-25',
  ARRAY['feature'],
  '{}'::jsonb,
  '2026-04-16T08:00:00.000Z',
  NULL,
  NULL,
  '2026-04-16T12:00:00.000Z',
  '2026-04-17T12:00:00.000Z',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  NULL
),
(
  '18b9c0d1-e2f3-4456-5890-123456abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'ACME-2',
  'Fix crash on checkout',
  'Null pointer when applying coupon on Android 14',
  'bug',
  'todo',
  'urgent',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  NULL,
  NULL,
  NULL,
  'f6a7b8c9-d0e1-4234-3678-901234abcdef',
  NULL,
  120,
  120,
  0,
  'rank-002',
  '2026-04-18',
  ARRAY['bug'],
  '{}'::jsonb,
  NULL,
  NULL,
  NULL,
  '2026-04-17T09:00:00.000Z',
  '2026-04-17T09:30:00.000Z',
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  NULL
),
(
  '29c0d1e2-f3a4-4567-6901-234567abcdef',
  'b2c3d4e5-f6a7-4890-9234-567890abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'ACME-3',
  'Design system: buttons',
  'Define primary/secondary/destructive button specs',
  'task',
  'done',
  'medium',
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  NULL,
  NULL,
  NULL,
  'f6a7b8c9-d0e1-4234-3678-901234abcdef',
  3,
  180,
  0,
  180,
  'rank-000',
  '2026-04-15',
  ARRAY['feature'],
  '{}'::jsonb,
  '2026-04-10T10:00:00.000Z',
  '2026-04-15T16:00:00.000Z',
  'fixed',
  '2026-04-10T10:00:00.000Z',
  '2026-04-15T16:00:00.000Z',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  NULL
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO issue_activity (id, issue_id, actor_user_id, action, payload, created_at) VALUES
('de000005-0001-4001-8001-000000000005', '07a8b9c0-d1e2-4345-4789-012345abcdef', '121da8a1-759e-475d-8974-1c3b09e7eab1', 'created', '{"from":null}'::jsonb, '2026-04-16T12:00:00.000Z'),
('de000006-0001-4001-8001-000000000006', '07a8b9c0-d1e2-4345-4789-012345abcdef', '3ad4e5f6-a5b6-4678-8012-345678abcdef', 'status_changed', '{"from":"todo","to":"in_progress"}'::jsonb, '2026-04-16T14:00:00.000Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO issue_comments (id, issue_id, user_id, content, is_edited, created_at, updated_at) VALUES (
  'de000007-0001-4001-8001-000000000007',
  '07a8b9c0-d1e2-4345-4789-012345abcdef',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'Staging credentials are in 1Password vault "Acme Mobile".',
  FALSE,
  '2026-04-16T15:00:00.000Z',
  '2026-04-16T15:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO issue_attachments (
  id, issue_id, user_id, file_name, file_size, file_type, storage_path, created_at
) VALUES (
  'de000008-0001-4001-8001-000000000008',
  '07a8b9c0-d1e2-4345-4789-012345abcdef',
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  'flow-diagram.png',
  245760,
  'image/png',
  's3://demo-bucket/acme/ACME-1/flow-diagram.png',
  '2026-04-16T13:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO issue_links (id, source_id, target_id, link_type, created_by, created_at) VALUES (
  'de000009-0001-4001-8001-000000000009',
  '07a8b9c0-d1e2-4345-4789-012345abcdef',
  '29c0d1e2-f3a4-4567-6901-234567abcdef',
  'relates_to',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-16T12:30:00.000Z'
)
ON CONFLICT (source_id, target_id, link_type) DO NOTHING;

INSERT INTO issue_watchers (issue_id, user_id) VALUES
('07a8b9c0-d1e2-4345-4789-012345abcdef', '121da8a1-759e-475d-8974-1c3b09e7eab1')
ON CONFLICT (issue_id, user_id) DO NOTHING;

INSERT INTO issue_status_history (
  id, issue_id, from_status, to_status, transition_note, changed_by, changed_at
) VALUES (
  'de00000a-0001-4001-8001-00000000000a',
  '07a8b9c0-d1e2-4345-4789-012345abcdef',
  'todo',
  'in_progress',
  'Starting implementation',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  '2026-04-16T14:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO worklogs (
  id, issue_id, user_id, time_spent, logged_date, comment, source, created_at
) VALUES (
  'de00000b-0001-4001-8001-00000000000b',
  '07a8b9c0-d1e2-4345-4789-012345abcdef',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  120,
  '2026-04-16',
  'FCM setup and test messages',
  'manual',
  '2026-04-16T17:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 5) time-svc  —  database: rwptms_time  (TIME_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO shifts (
  id, organization_id, name, start_time, end_time, timezone, expected_hours,
  grace_period_mins, is_active, created_at, updated_at
) VALUES (
  'de00000c-0001-4001-8001-00000000000c',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Cairo office — default',
  '09:00',
  '17:00',
  'Africa/Cairo',
  8.00,
  15,
  TRUE,
  '2026-04-17T08:00:00.000Z',
  '2026-04-17T08:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO shift_assignments (
  id, organization_id, shift_id, user_id, team_id, start_date, end_date, is_active, created_at, updated_at
) VALUES (
  'de00000d-0001-4001-8001-00000000000d',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'de00000c-0001-4001-8001-00000000000c',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  NULL,
  '2026-04-01',
  NULL,
  TRUE,
  '2026-04-17T08:01:00.000Z',
  '2026-04-17T08:01:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO work_sessions (
  id, user_id, organization_id, status, checked_in_at, checked_out_at,
  effective_start_time, effective_end_time, total_secs, active_secs, idle_secs,
  effective_work_secs, effective_active_secs, effective_idle_secs,
  overtime_seconds, idle_overtime_seconds, net_overtime_seconds, productivity_pct,
  date, shift_id, expected_shift_secs, is_late, left_early, auto_checkout,
  ip_address, agent_version, created_at
) VALUES (
  'de00000e-0001-4001-8001-00000000000e',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'completed',
  '2026-04-17T07:58:00.000Z',
  '2026-04-17T16:05:00.000Z',
  '2026-04-17T08:00:00.000Z',
  '2026-04-17T16:00:00.000Z',
  28800,
  25200,
  1800,
  28800,
  25200,
  1800,
  300,
  0,
  300,
  87.50,
  '2026-04-17',
  'de00000c-0001-4001-8001-00000000000c',
  28800,
  FALSE,
  FALSE,
  FALSE,
  '196.32.120.10',
  '1.4.2',
  '2026-04-17T07:58:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO work_session_breaks (
  id, work_session_id, break_type, started_at, ended_at, duration_secs, created_at
) VALUES (
  'de00000f-0001-4001-8001-00000000000f',
  'de00000e-0001-4001-8001-00000000000e',
  'lunch',
  '2026-04-17T12:00:00.000Z',
  '2026-04-17T12:45:00.000Z',
  2700,
  '2026-04-17T12:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO task_sessions (
  id, task_id, user_id, status, started_at, paused_at, ended_at, duration_secs, accumulated_secs, notes, created_at, updated_at
) VALUES (
  'de000010-0001-4001-8001-000000000010',
  '07a8b9c0-d1e2-4345-4789-012345abcdef',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'completed',
  '2026-04-17T09:00:00.000Z',
  NULL,
  '2026-04-17T11:00:00.000Z',
  7200,
  7200,
  'Deep work on FCM',
  '2026-04-17T09:00:00.000Z',
  '2026-04-17T11:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO leave_requests (
  id, organization_id, user_id, start_date, end_date, type, status, daily_fraction,
  reason, approved_by, approved_at, created_at, updated_at
) VALUES (
  'de000011-0001-4001-8001-000000000011',
  'dc7357f8-527f-4603-af9d-64f351437528',
  '4be5f6a7-b6c7-4789-8123-456789abcdef',
  '2026-04-21',
  '2026-04-23',
  'annual',
  'approved',
  1.00,
  'Family trip',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-16T11:00:00.000Z',
  '2026-04-16T10:00:00.000Z',
  '2026-04-16T11:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO holiday_calendar (
  id, organization_id, date, name, region, is_working_day, created_at, updated_at
) VALUES (
  'de000012-0001-4001-8001-000000000012',
  'dc7357f8-527f-4603-af9d-64f351437528',
  '2026-04-25',
  'Spring holiday (Egypt)',
  'EG',
  FALSE,
  '2026-04-01T00:00:00.000Z',
  '2026-04-01T00:00:00.000Z'
)
ON CONFLICT (organization_id, date, region) DO NOTHING;

INSERT INTO location_policies (
  id, organization_id, name, user_id, team_id, allowed_location_lat, allowed_location_lng,
  allowed_radius_km, enforce_on_checkin, enforce_on_checkout, is_active, created_at, updated_at
) VALUES (
  'de000032-0001-4001-8001-000000000032',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'HQ geofence',
  NULL,
  NULL,
  30.044420,
  31.235712,
  0.500,
  TRUE,
  FALSE,
  TRUE,
  '2026-04-17T08:02:00.000Z',
  '2026-04-17T08:02:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO work_mode_policies (
  id, organization_id, name, mode, user_id, team_id, strict_location, strict_tracking, is_active, created_at, updated_at
) VALUES (
  'de000013-0001-4001-8001-000000000013',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Hybrid — engineering',
  'hybrid',
  NULL,
  'f1e2d3c4-b5a6-4789-8123-456789abcdef',
  FALSE,
  TRUE,
  TRUE,
  '2026-04-17T08:03:00.000Z',
  '2026-04-17T08:03:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO attendance_disputes (
  id, organization_id, user_id, work_session_id, date, category, reason, status,
  manager_note, reviewed_by, reviewed_at, created_at, updated_at
) VALUES (
  'ad000001-0001-4001-8001-000000000001',
  'dc7357f8-527f-4603-af9d-64f351437528',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'de00000e-0001-4001-8001-00000000000e',
  '2026-04-17',
  'late_checkin',
  'VPN caused clock skew on laptop; local time was correct.',
  'pending',
  NULL,
  NULL,
  NULL,
  '2026-04-17T16:30:00.000Z',
  '2026-04-17T16:30:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO attendance_dispute_audit (
  id, dispute_id, actor_user_id, action, payload, created_at
) VALUES (
  'de000015-0001-4001-8001-000000000015',
  'ad000001-0001-4001-8001-000000000001',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'created',
  '{"source":"employee"}'::jsonb,
  '2026-04-17T16:30:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO session_reconciliation_logs (
  id, organization_id, user_id, work_session_id, sync_started_at, sync_ended_at,
  records_count, status, conflict_reason, client_clock_drift_ms, payload, created_at
) VALUES (
  'de000016-0001-4001-8001-000000000016',
  'dc7357f8-527f-4603-af9d-64f351437528',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'de00000e-0001-4001-8001-00000000000e',
  '2026-04-17T16:06:00.000Z',
  '2026-04-17T16:06:02.000Z',
  42,
  'success',
  NULL,
  120,
  '{"client":"desktop-agent"}'::jsonb,
  '2026-04-17T16:06:02.000Z'
)
ON CONFLICT (id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 6) agent-svc  —  database: rwptms_agent  (AGENT_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO agent_installations (
  id, user_id, organization_id, platform, agent_version, hostname, first_seen_at, last_seen_at,
  is_active, signing_key_hash, created_at
) VALUES (
  'de000017-0001-4001-8001-000000000017',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'macos',
  '1.4.2',
  'jane-macbook.local',
  '2026-04-10T09:00:00.000Z',
  '2026-04-17T16:10:00.000Z',
  TRUE,
  NULL,
  '2026-04-10T09:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO activity_logs (
  id, user_id, work_session_id, organization_id, app_name, window_title, active_tab_url,
  activity_type, app_category, started_at, ended_at, duration_secs, recorded_at, created_at
) VALUES (
  'de000033-0001-4001-8001-000000000033',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'de00000e-0001-4001-8001-00000000000e',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Cursor',
  'database-schema-reference.md — data',
  NULL,
  'active',
  'development',
  '2026-04-17T10:15:00.000Z',
  '2026-04-17T10:45:00.000Z',
  1800,
  '2026-04-17T10:45:00.000Z',
  '2026-04-17T10:45:00.000Z'
)
ON CONFLICT (user_id, app_name, started_at) DO NOTHING;

INSERT INTO app_classifications (
  id, organization_id, app_name, match_pattern, category, is_global, created_by, created_at, updated_at
) VALUES (
  'ac000001-0001-4001-8001-000000000001',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Slack',
  '%Slack%',
  'communication',
  FALSE,
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17T08:04:00.000Z',
  '2026-04-17T08:04:00.000Z'
)
ON CONFLICT (organization_id, app_name) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 7) screenshot-svc  —  database: rwptms_screenshots  (SCREENSHOTS_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO screenshots (
  id, user_id, work_session_id, organization_id, status, storage_path, file_size,
  thumbnail_path, checksum, captured_at, uploaded_at, retention_days, expires_at, created_at
) VALUES (
  'de00001a-0001-4001-8001-00000000001a',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'de00000e-0001-4001-8001-00000000000e',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'stored',
  'screenshots/dc7357f8/2026/04/17/sc000001.webp',
  182400,
  'screenshots/dc7357f8/2026/04/17/sc000001_thumb.webp',
  'sha256:demo_checksum_not_real',
  '2026-04-17T14:30:00.000Z',
  '2026-04-17T14:30:05.000Z',
  90,
  '2026-07-16T14:30:00.000Z',
  '2026-04-17T14:30:05.000Z'
)
ON CONFLICT (id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 8) report-svc  —  database: rwptms_reports  (REPORTS_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO productivity_reports (
  id, user_id, organization_id, report_date, period, total_work_secs, active_secs, idle_secs,
  effective_work_secs, focus_secs, expected_shift_secs, overtime_secs, net_overtime_secs,
  productivity_pct, raw_productivity_score, policy_adjusted_productivity_score,
  active_ratio, focus_ratio, task_efficiency_ratio, idle_penalty,
  tasks_started, tasks_completed, tasks_overdue, story_points_completed, expected_story_points,
  estimated_hours, actual_hours, efficiency_pct, top_app, productive_app_pct, distracting_app_pct,
  attendance_status, is_late, left_early, is_holiday, is_on_leave, score_confidence,
  confidence_reasons, policy_snapshot, fairness_flags, requires_human_review,
  generated_at, created_at
) VALUES (
  'de00001b-0001-4001-8001-00000000001b',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'dc7357f8-527f-4603-af9d-64f351437528',
  '2026-04-17',
  'day',
  28800,
  25200,
  1800,
  28800,
  19800,
  28800,
  300,
  300,
  87.50,
  86.00,
  87.50,
  0.8750,
  0.6875,
  0.8200,
  0.0500,
  2,
  1,
  0,
  3.00,
  5.00,
  7.50,
  8.00,
  95.00,
  'Cursor',
  62.00,
  8.00,
  'present',
  FALSE,
  FALSE,
  FALSE,
  FALSE,
  'high',
  '[]'::jsonb,
  '{}'::jsonb,
  '[]'::jsonb,
  FALSE,
  '2026-04-17T17:00:00.000Z',
  '2026-04-17T17:00:01.000Z'
)
ON CONFLICT (user_id, report_date) DO UPDATE SET
  total_work_secs = EXCLUDED.total_work_secs,
  generated_at = EXCLUDED.generated_at;

INSERT INTO app_usage_summaries (
  id, user_id, report_date, app_name, app_category, total_secs, pct_of_day, generated_at, created_at
) VALUES (
  'de00001c-0001-4001-8001-00000000001c',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17',
  'Cursor',
  'development',
  10800,
  37.50,
  '2026-04-17T17:00:00.000Z',
  '2026-04-17T17:00:01.000Z'
)
ON CONFLICT (user_id, report_date, app_name) DO NOTHING;

INSERT INTO kpi_thresholds (
  id, organization_id, metric_name, warning_threshold, critical_threshold,
  alert_manager, alert_employee, is_active, created_at
) VALUES (
  'de00001d-0001-4001-8001-00000000001d',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'productivity_pct',
  70.0000,
  50.0000,
  TRUE,
  FALSE,
  TRUE,
  '2026-04-17T08:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO kpi_alerts (
  id, organization_id, user_id, threshold_id, metric_name, metric_value, severity,
  triggered_at, resolved_at, is_resolved, created_at
) VALUES (
  'de00001e-0001-4001-8001-00000000001e',
  'dc7357f8-527f-4603-af9d-64f351437528',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'de00001d-0001-4001-8001-00000000001d',
  'productivity_pct',
  48.5000,
  'critical',
  '2026-04-16T18:00:00.000Z',
  NULL,
  FALSE,
  '2026-04-16T18:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO productivity_targets (
  id, organization_id, user_id, team_id, period, expected_story_points, expected_tasks,
  effective_from, effective_to, is_active, created_at, updated_at
) VALUES (
  'de00001f-0001-4001-8001-00000000001f',
  'dc7357f8-527f-4603-af9d-64f351437528',
  NULL,
  'f1e2d3c4-b5a6-4789-8123-456789abcdef',
  'week',
  21.00,
  12,
  '2026-04-14',
  '2026-04-27',
  TRUE,
  '2026-04-14T09:00:00.000Z',
  '2026-04-14T09:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO report_exports (
  id, requested_by, report_type, format, parameters, status, file_path, file_size,
  generated_at, expires_at, created_at
) VALUES (
  'de000020-0001-4001-8001-000000000020',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'productivity_weekly',
  'pdf',
  '{"week":"2026-W16"}'::jsonb,
  'completed',
  '/exports/acme/weekly-2026-W16.pdf',
  524288,
  '2026-04-17T17:05:00.000Z',
  '2026-05-17T17:05:00.000Z',
  '2026-04-17T17:05:00.000Z'
)
ON CONFLICT (id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 9) notif-svc  —  database: rwptms_notif  (NOTIF_DB_URL)
--    If notification_preferences columns differ in your migration, adjust this block.
-- -----------------------------------------------------------------------------

INSERT INTO notifications (
  id, user_id, organization_id, type, status, title, body, reference_type, reference_id, created_at, read_at
) VALUES (
  'de000021-0001-4001-8001-000000000021',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'task_assigned',
  'unread',
  'You were assigned ACME-2',
  'Sara assigned the checkout crash to you.',
  'issue',
  '18b9c0d1-e2f3-4456-5890-123456abcdef',
  '2026-04-17T09:35:00.000Z',
  NULL
)
ON CONFLICT (id) DO NOTHING;

-- Optional: uncomment and align columns with your entity if the insert fails.
-- INSERT INTO notification_preferences (id, user_id, email_enabled, in_app_enabled, updated_at)
-- VALUES ('de000034-0001-4001-8001-000000000034', '121da8a1-759e-475d-8974-1c3b09e7eab1', TRUE, TRUE, NOW());

INSERT INTO webhooks (
  id, organization_id, name, url, secret, events, is_active, created_by, created_at, updated_at
) VALUES (
  'de000022-0001-4001-8001-000000000022',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Slack — #engineering',
  'https://hooks.slack.com/services/DEMO/DEMO/DEMO',
  'whsec_demo_secret_replace_me',
  'issue.created,issue.updated',
  TRUE,
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17T08:10:00.000Z',
  '2026-04-17T08:10:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO webhook_deliveries (
  id, webhook_id, event, payload, http_status, response_body, attempt_count, next_retry_at, delivered_at, created_at
) VALUES (
  'de000023-0001-4001-8001-000000000023',
  'de000022-0001-4001-8001-000000000022',
  'issue.updated',
  '{"key":"ACME-1"}'::jsonb,
  200,
  'ok',
  1,
  NULL,
  '2026-04-17T12:01:00.000Z',
  '2026-04-17T12:01:00.000Z'
)
ON CONFLICT (id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 10) admin-svc  —  database: rwptms_admin  (ADMIN_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO system_settings (id, key, value, description, updated_by, updated_at) VALUES (
  'de000024-0001-4001-8001-000000000024',
  'maintenance_mode',
  'false',
  'Global maintenance flag',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17T08:00:00.000Z'
)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;

INSERT INTO audit_logs (
  id, organization_id, user_id, action, resource_type, resource_id, old_values, new_values,
  ip_address, user_agent, performed_at
) VALUES (
  'de000025-0001-4001-8001-000000000025',
  'dc7357f8-527f-4603-af9d-64f351437528',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'user.invited',
  'user',
  '3ad4e5f6-a5b6-4678-8012-345678abcdef',
  NULL,
  '{"email":"omar.hassan@acme.com"}'::jsonb,
  '196.32.120.10',
  'Mozilla/5.0',
  '2026-04-17T10:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO agent_versions (
  id, version, platform, release_notes, download_url, checksum, is_mandatory, released_at
) VALUES (
  'de000026-0001-4001-8001-000000000026',
  '1.4.2',
  'macos',
  'Stability fixes for sleep/wake on Apple Silicon.',
  'https://downloads.example.com/agent/macos/1.4.2.dmg',
  'sha256:demo',
  FALSE,
  '2026-04-15T12:00:00.000Z'
)
ON CONFLICT (version) DO UPDATE SET release_notes = EXCLUDED.release_notes;

INSERT INTO monitoring_policies (
  id, organization_id, screenshots_enabled, screenshot_interval_mins, screenshot_retention_days,
  idle_threshold_mins, track_window_titles, employees_can_view_own, policy_version,
  policy_acknowledged_at, created_at, updated_at
) VALUES (
  'de000027-0001-4001-8001-000000000027',
  'dc7357f8-527f-4603-af9d-64f351437528',
  TRUE,
  10,
  90,
  5,
  TRUE,
  TRUE,
  3,
  NULL,
  '2026-04-17T08:15:00.000Z',
  '2026-04-17T08:15:00.000Z'
)
ON CONFLICT (organization_id) DO UPDATE SET updated_at = EXCLUDED.updated_at;

INSERT INTO policy_acknowledgements (
  id, user_id, organization_id, policy_version, acknowledged_at, ip_address
) VALUES (
  'de000028-0001-4001-8001-000000000028',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'dc7357f8-527f-4603-af9d-64f351437528',
  3,
  '2026-04-17T08:20:00.000Z',
  '196.32.120.10'
)
ON CONFLICT (user_id, organization_id) DO UPDATE SET policy_version = EXCLUDED.policy_version;


-- -----------------------------------------------------------------------------
-- 11) comm-svc  —  database: rwptms_comm  (COMM_DB_URL)
-- -----------------------------------------------------------------------------

INSERT INTO channels (
  id, organization_id, name, slug, description, type, team_id, is_readonly, is_archived,
  created_by, created_at, updated_at, ended_at
) VALUES (
  'de000029-0001-4001-8001-000000000029',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'general',
  'general',
  'Company-wide announcements and chatter',
  'general',
  NULL,
  FALSE,
  FALSE,
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-16T16:00:00.000Z',
  '2026-04-16T16:00:00.000Z',
  NULL
)
ON CONFLICT (organization_id, slug) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  type = EXCLUDED.type,
  team_id = EXCLUDED.team_id,
  is_readonly = EXCLUDED.is_readonly,
  is_archived = EXCLUDED.is_archived,
  created_by = EXCLUDED.created_by,
  created_at = EXCLUDED.created_at,
  updated_at = EXCLUDED.updated_at,
  ended_at = EXCLUDED.ended_at;

INSERT INTO channel_members (
  id, channel_id, user_id, role, last_read_at, is_muted, joined_at
) VALUES
('de00002a-0001-4001-8001-00000000002a', (SELECT id FROM channels WHERE organization_id = 'dc7357f8-527f-4603-af9d-64f351437528' AND slug = 'general' LIMIT 1), '121da8a1-759e-475d-8974-1c3b09e7eab1', 'admin', '2026-04-17T17:00:00.000Z', FALSE, '2026-04-16T16:00:00.000Z'),
('de00002b-0001-4001-8001-00000000002b', (SELECT id FROM channels WHERE organization_id = 'dc7357f8-527f-4603-af9d-64f351437528' AND slug = 'general' LIMIT 1), '3ad4e5f6-a5b6-4678-8012-345678abcdef', 'member', '2026-04-17T16:30:00.000Z', FALSE, '2026-04-16T16:05:00.000Z'),
('de00002c-0001-4001-8001-00000000002c', (SELECT id FROM channels WHERE organization_id = 'dc7357f8-527f-4603-af9d-64f351437528' AND slug = 'general' LIMIT 1), '4be5f6a7-b6c7-4789-8123-456789abcdef', 'member', NULL, FALSE, '2026-04-16T16:05:00.000Z')
ON CONFLICT (channel_id, user_id) DO NOTHING;

INSERT INTO messages (
  id, channel_id, user_id, organization_id, content, content_type, parent_id, is_edited, is_deleted,
  reactions, mentions, is_pinned, created_at, edited_at
) VALUES (
  'de00002d-0001-4001-8001-00000000002d',
  (SELECT id FROM channels WHERE organization_id = 'dc7357f8-527f-4603-af9d-64f351437528' AND slug = 'general' LIMIT 1),
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Welcome to Acme — kickoff for Mobile App sprint is tomorrow 10:00 Cairo.',
  'text',
  NULL,
  FALSE,
  FALSE,
  '{}'::jsonb,
  NULL,
  FALSE,
  '2026-04-16T16:10:00.000Z',
  NULL
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO message_attachments (
  id, message_id, file_name, file_size, file_type, storage_path, thumbnail, created_at
) VALUES (
  'de00002e-0001-4001-8001-00000000002e',
  'de00002d-0001-4001-8001-00000000002d',
  'sprint-goals.pdf',
  98304,
  'application/pdf',
  'comm/files/demo/sprint-goals.pdf',
  NULL,
  '2026-04-16T16:10:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO voice_rooms (
  id, channel_id, organization_id, name, livekit_room, is_active, max_participants, created_by, created_at, ended_at
) VALUES (
  'de00002f-0001-4001-8001-00000000002f',
  (SELECT id FROM channels WHERE organization_id = 'dc7357f8-527f-4603-af9d-64f351437528' AND slug = 'general' LIMIT 1),
  'dc7357f8-527f-4603-af9d-64f351437528',
  'Daily standup',
  'acme-general-daily-20260417',
  TRUE,
  20,
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17T08:00:00.000Z',
  NULL
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO voice_participants (
  id, room_id, user_id, joined_at, left_at, is_muted, is_video, is_screen_sharing
) VALUES (
  'de000030-0001-4001-8001-000000000030',
  'de00002f-0001-4001-8001-00000000002f',
  '121da8a1-759e-475d-8974-1c3b09e7eab1',
  '2026-04-17T08:00:05.000Z',
  '2026-04-17T08:14:50.000Z',
  FALSE,
  TRUE,
  FALSE
)
ON CONFLICT (id) DO NOTHING;


-- -----------------------------------------------------------------------------
-- 12) auth-svc — optional invitation example (org_id is logical ref only)
-- -----------------------------------------------------------------------------

INSERT INTO invitation_tokens (
  id, token_hash, org_id, email, role, expires_at, created_at
) VALUES (
  'de000031-0001-4001-8001-000000000031',
  'hash_demo_invite_replace_with_real_hash',
  'dc7357f8-527f-4603-af9d-64f351437528',
  'new.hire@acme.com',
  'member',
  '2026-04-24T23:59:59.000Z',
  '2026-04-17T12:00:00.000Z'
)
ON CONFLICT (id) DO NOTHING;

-- End of seed script

-- =============================================================================
-- RWPTMS — 30-day demo bulk (≈ 2026-03-19 … 2026-04-17, weekdays)
-- Apply after seed-demo-data.sql. Same org/users as main seed.
-- Requires: pgcrypto (gen_random_uuid)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 13) time-svc — 30-day bulk (rwptms_time / TIME_DB_URL)
-- -----------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shift assignments for Omar (Engineering) and Sara (Design)
INSERT INTO shift_assignments (
  id, organization_id, shift_id, user_id, team_id, start_date, end_date, is_active, created_at, updated_at
) VALUES
  (
    'ba000001-0001-4001-8001-000000000001',
    'dc7357f8-527f-4603-af9d-64f351437528',
    'de00000c-0001-4001-8001-00000000000c',
    '3ad4e5f6-a5b6-4678-8012-345678abcdef',
    'f1e2d3c4-b5a6-4789-8123-456789abcdef',
    '2026-03-01',
    NULL,
    TRUE,
    NOW(),
    NOW()
  ),
  (
    'ba000002-0001-4001-8001-000000000002',
    'dc7357f8-527f-4603-af9d-64f351437528',
    'de00000c-0001-4001-8001-00000000000c',
    '4be5f6a7-b6c7-4789-8123-456789abcdef',
    'a1b2c3d4-e5f6-4789-8123-456789abcdef',
    '2026-03-01',
    NULL,
    TRUE,
    NOW(),
    NOW()
  )
ON CONFLICT (id) DO NOTHING;

-- One completed work session per user per weekday (skip Sara on approved leave Apr 21–23)
INSERT INTO work_sessions (
  id, user_id, organization_id, status,
  checked_in_at, checked_out_at,
  effective_start_time, effective_end_time,
  total_secs, active_secs, idle_secs,
  effective_work_secs, effective_active_secs, effective_idle_secs,
  overtime_seconds, idle_overtime_seconds, net_overtime_seconds,
  productivity_pct,
  date, shift_id, expected_shift_secs,
  is_late, left_early, auto_checkout,
  ip_address, agent_version, created_at
)
SELECT
  gen_random_uuid(),
  u.uid,
  'dc7357f8-527f-4603-af9d-64f351437528'::uuid,
  'completed',
  (d + TIME '07:55') AT TIME ZONE 'UTC',
  (d + TIME '16:05') AT TIME ZONE 'UTC',
  (d + TIME '08:00') AT TIME ZONE 'UTC',
  (d + TIME '16:00') AT TIME ZONE 'UTC',
  (26000 + floor(random() * 3500))::int,
  (22800 + floor(random() * 2800))::int,
  (700 + floor(random() * 700))::int,
  (26000 + floor(random() * 3500))::int,
  (22800 + floor(random() * 2800))::int,
  (700 + floor(random() * 700))::int,
  (floor(random() * 450))::int,
  0,
  (floor(random() * 220))::int,
  (72 + random() * 18)::numeric(5, 2),
  d::date,
  'de00000c-0001-4001-8001-00000000000c'::uuid,
  28800,
  FALSE,
  FALSE,
  FALSE,
  '196.32.120.10',
  '1.4.2',
  (d + TIME '08:00') AT TIME ZONE 'UTC'
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '1 day') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid),
    ('4be5f6a7-b6c7-4789-8123-456789abcdef'::uuid)
) AS u(uid)
WHERE EXTRACT(ISODOW FROM d) < 6
  AND NOT (
    u.uid = '4be5f6a7-b6c7-4789-8123-456789abcdef'::uuid
    AND d BETWEEN '2026-04-21' AND '2026-04-23'
  )
  AND NOT EXISTS (
    SELECT 1 FROM work_sessions ws
    WHERE ws.user_id = u.uid::text AND ws.date = d::date
  );

INSERT INTO work_session_breaks (
  id, work_session_id, break_type, started_at, ended_at, duration_secs, created_at
)
SELECT
  gen_random_uuid(),
  ws.id,
  'lunch',
  (ws.date::timestamp + INTERVAL '12 hours') AT TIME ZONE 'UTC',
  (ws.date::timestamp + INTERVAL '12 hours 45 minutes') AT TIME ZONE 'UTC',
  2700,
  ws.checked_in_at
FROM work_sessions ws
WHERE ws.organization_id = 'dc7357f8-527f-4603-af9d-64f351437528'
  AND ws.date BETWEEN '2026-03-19' AND '2026-04-17'
  AND NOT EXISTS (SELECT 1 FROM work_session_breaks b WHERE b.work_session_id = ws.id);

INSERT INTO task_sessions (
  id, task_id, user_id, status, started_at, paused_at, ended_at,
  duration_secs, accumulated_secs, notes, created_at, updated_at
)
SELECT
  gen_random_uuid(),
  '07a8b9c0-d1e2-4345-4789-012345abcdef'::uuid,
  '3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid,
  'ended',
  (d + TIME '09:00') AT TIME ZONE 'UTC',
  NULL,
  (d + TIME '11:00') AT TIME ZONE 'UTC',
  7200,
  7200,
  'Demo: deep work block (seed)',
  (d + TIME '09:00') AT TIME ZONE 'UTC',
  (d + TIME '11:00') AT TIME ZONE 'UTC'
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '1 day') AS d
WHERE EXTRACT(ISODOW FROM d) < 6
  AND NOT EXISTS (
    SELECT 1 FROM task_sessions t
    WHERE t.task_id = '07a8b9c0-d1e2-4345-4789-012345abcdef'
      AND t.user_id = '3ad4e5f6-a5b6-4678-8012-345678abcdef'
      AND t.started_at::date = d
  );

-- -----------------------------------------------------------------------------
-- 14) agent-svc — 30-day bulk (rwptms_agent / AGENT_DB_URL)
-- Unique (user_id, app_name, started_at): vary started_at with slot index + hash
-- -----------------------------------------------------------------------------

INSERT INTO activity_logs (
  id, user_id, work_session_id, organization_id, app_name, window_title, active_tab_url,
  activity_type, app_category, started_at, ended_at, duration_secs, recorded_at, created_at
)
SELECT
  gen_random_uuid(),
  u.uid,
  NULL::uuid,
  'dc7357f8-527f-4603-af9d-64f351437528'::uuid,
  a.app_name,
  a.app_name || ' — demo window',
  NULL::varchar,
  'idle',
  a.cat,
  (d::timestamp + ((9 * 3600 + slot * 2400 + mod(abs(hashtext(u.uid::text || d::text || a.app_name || slot::text)), 1200)) || ' seconds')::interval) AT TIME ZONE 'UTC',
  (d::timestamp + ((9 * 3600 + slot * 2400 + mod(abs(hashtext(u.uid::text || d::text || a.app_name || slot::text)), 1200) + 1200) || ' seconds')::interval) AT TIME ZONE 'UTC',
  1200,
  (d::timestamp + ((9 * 3600 + slot * 2400 + mod(abs(hashtext(u.uid::text || d::text || a.app_name || slot::text)), 1200) + 1200) || ' seconds')::interval) AT TIME ZONE 'UTC',
  (d::timestamp + ((9 * 3600 + slot * 2400 + mod(abs(hashtext(u.uid::text || d::text || a.app_name || slot::text)), 1200) + 1200) || ' seconds')::interval) AT TIME ZONE 'UTC'
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '1 day') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid),
    ('4be5f6a7-b6c7-4789-8123-456789abcdef'::uuid)
) AS u(uid)
CROSS JOIN (VALUES
  ('Cursor', 'neutral'),
  ('Slack', 'neutral'),
  ('Google Chrome', 'neutral'),
  ('Visual Studio Code', 'productive'),
  ('Figma', 'productive')
) AS a(app_name, cat)
CROSS JOIN generate_series(0, 2) AS slot
WHERE EXTRACT(ISODOW FROM d) < 6
ON CONFLICT (user_id, app_name, started_at) DO NOTHING;

INSERT INTO app_classifications (
  id, organization_id, app_name, match_pattern, category, is_global, created_by, created_at, updated_at
)
VALUES
  (
    gen_random_uuid(),
    'dc7357f8-527f-4603-af9d-64f351437528',
    'Google Chrome',
    '%Chrome%',
    'neutral',
    FALSE,
    '121da8a1-759e-475d-8974-1c3b09e7eab1',
    NOW(),
    NOW()
  ),
  (
    gen_random_uuid(),
    'dc7357f8-527f-4603-af9d-64f351437528',
    'Figma',
    '%Figma%',
    'productive',
    FALSE,
    '121da8a1-759e-475d-8974-1c3b09e7eab1',
    NOW(),
    NOW()
  )
ON CONFLICT (organization_id, app_name) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 15) screenshot-svc — sparse 30-day bulk (rwptms_screenshots)
-- -----------------------------------------------------------------------------

INSERT INTO screenshots (
  id, user_id, work_session_id, organization_id, status, storage_path, file_size,
  thumbnail_path, checksum, captured_at, uploaded_at, retention_days, expires_at, created_at
)
SELECT
  gen_random_uuid(),
  u.uid,
  NULL::uuid,
  'dc7357f8-527f-4603-af9d-64f351437528'::uuid,
  'stored',
  'screenshots/dc7357f8/demo/' || to_char(d, 'YYYY/MM/DD') || '/' || substr(u.uid::text, 1, 8) || '.webp',
  150000 + floor(random() * 80000)::bigint,
  NULL::varchar,
  'sha256:demo',
  (d + TIME '14:00') AT TIME ZONE 'UTC' + (random() * INTERVAL '2 hours'),
  (d + TIME '14:01') AT TIME ZONE 'UTC' + (random() * INTERVAL '2 hours'),
  90,
  (d + INTERVAL '90 days')::timestamptz,
  (d + TIME '14:01') AT TIME ZONE 'UTC'
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '3 days') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid)
) AS u(uid)
WHERE EXTRACT(ISODOW FROM d) < 6;

-- -----------------------------------------------------------------------------
-- 16) report-svc — 30-day bulk (rwptms_reports)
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
)
SELECT
  gen_random_uuid(),
  u.uid,
  'dc7357f8-527f-4603-af9d-64f351437528'::uuid,
  d::date,
  'day',
  (25000 + floor(random() * 4500))::int,
  (22000 + floor(random() * 3500))::int,
  (600 + floor(random() * 900))::int,
  (25000 + floor(random() * 4500))::int,
  (15000 + floor(random() * 5000))::int,
  28800,
  (floor(random() * 600))::int,
  (floor(random() * 400))::int,
  (65 + random() * 25)::numeric(5, 2),
  (64 + random() * 25)::numeric(5, 2),
  (65 + random() * 25)::numeric(5, 2),
  0.80 + random() * 0.15,
  0.55 + random() * 0.2,
  0.70 + random() * 0.2,
  0.02 + random() * 0.08,
  (1 + floor(random() * 3))::int,
  (floor(random() * 3))::int,
  0,
  (random() * 5)::numeric(10, 2),
  (3 + random() * 4)::numeric(10, 2),
  (5 + random() * 4)::numeric(10, 2),
  (5 + random() * 4)::numeric(10, 2),
  (85 + random() * 12)::numeric(5, 2),
  (CASE WHEN random() > 0.5 THEN 'Cursor' ELSE 'Visual Studio Code' END),
  (45 + random() * 30)::numeric(5, 2),
  (3 + random() * 10)::numeric(5, 2),
  'present',
  FALSE,
  FALSE,
  d = '2026-04-25',
  FALSE,
  'medium',
  '[]'::jsonb,
  '{}'::jsonb,
  '[]'::jsonb,
  FALSE,
  (d + TIME '18:00') AT TIME ZONE 'UTC',
  (d + TIME '18:00') AT TIME ZONE 'UTC'
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '1 day') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid),
    ('4be5f6a7-b6c7-4789-8123-456789abcdef'::uuid)
) AS u(uid)
ON CONFLICT (user_id, report_date) DO UPDATE SET
  total_work_secs = EXCLUDED.total_work_secs,
  active_secs = EXCLUDED.active_secs,
  productivity_pct = EXCLUDED.productivity_pct,
  generated_at = EXCLUDED.generated_at;

INSERT INTO app_usage_summaries (
  id, user_id, report_date, app_name, app_category, total_secs, pct_of_day, generated_at, created_at
)
SELECT
  gen_random_uuid(),
  u.uid,
  d::date,
  apps.nm,
  apps.cat,
  (2000 + floor(random() * 8000))::int,
  (15 + random() * 35)::numeric(5, 2),
  (d + TIME '18:00') AT TIME ZONE 'UTC',
  (d + TIME '18:00') AT TIME ZONE 'UTC'
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '1 day') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid),
    ('4be5f6a7-b6c7-4789-8123-456789abcdef'::uuid)
) AS u(uid)
CROSS JOIN (VALUES
  ('Cursor', 'neutral'),
  ('Slack', 'neutral'),
  ('Google Chrome', 'neutral')
) AS apps(nm, cat)
ON CONFLICT (user_id, report_date, app_name) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 17) task-svc — 30-day bulk (rwptms_tasks)
-- -----------------------------------------------------------------------------

INSERT INTO worklogs (
  id, issue_id, user_id, time_spent, logged_date, comment, source, created_at
)
SELECT
  gen_random_uuid(),
  '07a8b9c0-d1e2-4345-4789-012345abcdef'::uuid,
  u.uid,
  (30 + floor(random() * 120))::int,
  d::date,
  'Seeded month worklog',
  'manual',
  (d + TIME '17:00') AT TIME ZONE 'UTC'
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '1 day') AS d
CROSS JOIN (
  VALUES
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid),
    ('4be5f6a7-b6c7-4789-8123-456789abcdef'::uuid)
) AS u(uid)
WHERE EXTRACT(ISODOW FROM d) < 6
  AND NOT EXISTS (
    SELECT 1 FROM worklogs w
    WHERE w.issue_id = '07a8b9c0-d1e2-4345-4789-012345abcdef'::uuid
      AND w.user_id = u.uid::text
      AND w.logged_date = d::date
  );

INSERT INTO issue_activity (
  id, issue_id, actor_user_id, action, payload, created_at
)
SELECT
  gen_random_uuid(),
  '07a8b9c0-d1e2-4345-4789-012345abcdef'::uuid,
  u.uid,
  'commented',
  jsonb_build_object('seed', true, 'day', d::text),
  (d + TIME '16:00') AT TIME ZONE 'UTC'
FROM generate_series('2026-03-24'::date, '2026-04-17'::date, INTERVAL '7 days') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid)
) AS u(uid)
WHERE EXTRACT(ISODOW FROM d) < 6;

-- -----------------------------------------------------------------------------
-- 18) notif-svc — 30-day bulk (rwptms_notif)
-- -----------------------------------------------------------------------------

INSERT INTO notifications (
  id, user_id, organization_id, type, status, title, body, reference_type, reference_id, created_at, read_at
)
SELECT
  gen_random_uuid(),
  u.uid,
  'dc7357f8-527f-4603-af9d-64f351437528'::uuid,
  'daily_summary',
  CASE WHEN random() > 0.3 THEN 'read' ELSE 'unread' END,
  'Daily summary — ' || to_char(d, 'YYYY-MM-DD'),
  'Demo notification for Acme (seed).',
  NULL::varchar,
  NULL::uuid,
  (d + TIME '08:30') AT TIME ZONE 'UTC',
  CASE WHEN random() > 0.3 THEN (d + TIME '09:00') AT TIME ZONE 'UTC' ELSE NULL END
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '1 day') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid),
    ('4be5f6a7-b6c7-4789-8123-456789abcdef'::uuid)
) AS u(uid)
WHERE EXTRACT(ISODOW FROM d) < 6;

-- -----------------------------------------------------------------------------
-- 19) comm-svc — 30-day bulk (rwptms_comm)
-- -----------------------------------------------------------------------------

INSERT INTO messages (
  id, channel_id, user_id, organization_id, content, content_type, parent_id, is_edited, is_deleted,
  reactions, mentions, is_pinned, created_at, edited_at
)
SELECT
  gen_random_uuid(),
  (SELECT id FROM channels WHERE organization_id = 'dc7357f8-527f-4603-af9d-64f351437528' AND slug = 'general' LIMIT 1),
  u.uid,
  'dc7357f8-527f-4603-af9d-64f351437528'::uuid,
  'Standup notes ' || to_char(d, 'Mon DD') || ' — seeded demo thread.',
  'text',
  NULL::uuid,
  FALSE,
  FALSE,
  '{}'::jsonb,
  NULL::uuid[],
  FALSE,
  (d + TIME '10:00') AT TIME ZONE 'UTC',
  NULL::timestamptz
FROM generate_series('2026-03-19'::date, '2026-04-17'::date, INTERVAL '2 days') AS d
CROSS JOIN (
  VALUES
    ('121da8a1-759e-475d-8974-1c3b09e7eab1'::uuid),
    ('3ad4e5f6-a5b6-4678-8012-345678abcdef'::uuid)
) AS u(uid)
WHERE EXTRACT(ISODOW FROM d) < 6;

-- End of month extension

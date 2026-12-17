/* eslint-disable prettier/prettier */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unnecessary-type-assertion */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'crypto';
import { Client } from 'pg';
import * as bcrypt from 'bcrypt';

loadEnv();

type OrgSize = 'small' | 'medium' | 'large';
type DbKey =
  | 'AUTH_DB_URL'
  | 'USERS_DB_URL'
  | 'PROJECTS_DB_URL'
  | 'TASKS_DB_URL'
  | 'TIME_DB_URL'
  | 'AGENT_DB_URL'
  | 'REPORTS_DB_URL'
  | 'NOTIF_DB_URL'
  | 'ADMIN_DB_URL';

const DB_KEYS: DbKey[] = [
  'AUTH_DB_URL',
  'USERS_DB_URL',
  'PROJECTS_DB_URL',
  'TASKS_DB_URL',
  'TIME_DB_URL',
  'AGENT_DB_URL',
  'REPORTS_DB_URL',
  'NOTIF_DB_URL',
  'ADMIN_DB_URL',
];

const ORG_USER_DEFAULTS: Record<OrgSize, number> = {
  small: 15,
  medium: 45,
  large: 120,
};

interface Config {
  orgId: string;
  users: number;
  days: number;
  orgSize: OrgSize;
  randomSeed: number;
  resetSince?: string;
}

interface SimUser {
  id: string;
  email: string;
  role: 'org_admin' | 'manager' | 'employee';
  teamId: string | null;
}

const SEEDED_LOGIN_PASSWORD = 'SeededPass#2026';

function orgEmailPrefix(orgId: string): string {
  return orgId.replace(/-/g, '').slice(0, 8).toLowerCase();
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

function getInt(flag: string, fallback: number): number {
  const raw = getArg(flag);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickOne<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)] as T;
}

function plusMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

async function hardDeleteSince(dbLabel: string, dbUrl: string, orgId: string, sinceIso: string) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    await client.query(
      `
      DO $$
      DECLARE
        v_tbl record;
      BEGIN
        FOR v_tbl IN
          SELECT t.table_schema, t.table_name,
                 EXISTS (
                   SELECT 1 FROM information_schema.columns c
                   WHERE c.table_schema=t.table_schema AND c.table_name=t.table_name
                     AND c.column_name='organization_id'
                 ) has_org,
                 EXISTS (
                   SELECT 1 FROM information_schema.columns c
                   WHERE c.table_schema=t.table_schema AND c.table_name=t.table_name
                     AND c.column_name='created_at'
                 ) has_created
          FROM information_schema.tables t
          WHERE t.table_schema='public' AND t.table_type='BASE TABLE'
        LOOP
          IF NOT v_tbl.has_org THEN
            CONTINUE;
          END IF;
          BEGIN
            IF v_tbl.has_created THEN
              EXECUTE format('DELETE FROM %I.%I WHERE organization_id = $1::uuid AND created_at >= $2::timestamptz', v_tbl.table_schema, v_tbl.table_name)
              USING $1::uuid, $2::timestamptz;
            ELSE
              EXECUTE format('DELETE FROM %I.%I WHERE organization_id = $1::uuid', v_tbl.table_schema, v_tbl.table_name)
              USING $1::uuid;
            END IF;
          EXCEPTION WHEN others THEN
            CONTINUE;
          END;
        END LOOP;
      END $$;
      `,
      [orgId, sinceIso],
    );
    console.log(`🧹 ${dbLabel} reset complete`);
  } finally {
    await client.end();
  }
}

async function connectDbs(): Promise<Map<DbKey, Client>> {
  const map = new Map<DbKey, Client>();
  for (const key of DB_KEYS) {
    const url = process.env[key];
    if (!url) {
      console.log(`⚠️ skipping ${key} (env missing)`);
      continue;
    }
    const client = new Client({ connectionString: url });
    await client.connect();
    map.set(key, client);
  }
  return map;
}

async function ensureUsers(usersDb: Client, cfg: Config): Promise<SimUser[]> {
  await usersDb.query(
    `
    INSERT INTO organizations (id, name, slug, plan, max_users, timezone, work_start_time, work_end_time, work_days, is_active)
    VALUES ($1::uuid, 'Full System Demo Org', 'full-demo-' || left($1::text, 8), 'enterprise', 1000, 'UTC', '09:00', '17:00', '1,2,3,4,5', true)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      is_active = true
    `,
    [cfg.orgId],
  );

  const teamNames = ['Engineering', 'Design', 'QA', 'Operations'];
  const teamIds: string[] = [];
  for (const teamName of teamNames) {
    const existing = await usersDb.query<{ id: string }>(
      `
      SELECT id
      FROM teams
      WHERE organization_id = $1::uuid AND name = $2
      LIMIT 1
      `,
      [cfg.orgId, teamName],
    );
    if (existing.rows[0]) {
      teamIds.push(existing.rows[0].id);
      continue;
    }
    const ins = await usersDb.query<{ id: string }>(
      `
      INSERT INTO teams (organization_id, name, description, manager_id, color)
      VALUES ($1::uuid, $2, $3, NULL, '#6366F1')
      RETURNING id
      `,
      [cfg.orgId, teamName, `${teamName} seeded team`],
    );
    if (ins.rows[0]) {
      teamIds.push(ins.rows[0].id);
    }
  }

  const users: SimUser[] = [];
  for (let i = 0; i < cfg.users; i++) {
    const role: SimUser['role'] = i === 0 ? 'org_admin' : i < 5 ? 'manager' : 'employee';
    const generatedId = randomUUID();
    const teamId = teamIds.length ? teamIds[i % teamIds.length]! : null;
    const firstName = `Seed${i + 1}`;
    const lastName = role === 'manager' ? 'Manager' : role === 'org_admin' ? 'Admin' : 'User';
    const email = `seed.${orgEmailPrefix(cfg.orgId)}.user.${i + 1}+full@demo.local`;
    const userRow = await usersDb.query<{ id: string }>(
      `
      INSERT INTO users (
        id, organization_id, email, first_name, last_name, role, status, department, job_title, timezone
      ) VALUES (
        $1::uuid, $2::uuid, $3, $4, $5, $6, 'active', $7, $8, 'UTC'
      )
      ON CONFLICT (organization_id, email) DO UPDATE SET
        status = 'active',
        organization_id = EXCLUDED.organization_id
      RETURNING id
      `,
      [generatedId, cfg.orgId, email, firstName, lastName, role, teamId ? 'Core' : 'General', role],
    );
    const persistedId = userRow.rows[0]?.id ?? generatedId;
    users.push({ id: persistedId, email, role, teamId });
  }

  if (teamIds.length) {
    for (const user of users.filter((u) => u.teamId)) {
      await usersDb.query(
        `
        INSERT INTO team_members (team_id, user_id)
        VALUES ($1::uuid, $2::uuid)
        ON CONFLICT (team_id, user_id) DO NOTHING
        `,
        [user.teamId, user.id],
      );
    }
  }

  return users;
}

async function ensureAuthUsers(authDb: Client, users: SimUser[]) {
  const passwordHash = await bcrypt.hash(SEEDED_LOGIN_PASSWORD, 12);
  for (const user of users) {
    await authDb.query(
      `
      INSERT INTO auth_users (id, email, password_hash, status, mfa_enabled, failed_login_attempts, locked_until, last_login_at)
      VALUES ($1::uuid, $2, $3, 'active', false, 0, NULL, NULL)
      ON CONFLICT (email) DO UPDATE SET
        id = EXCLUDED.id,
        password_hash = EXCLUDED.password_hash,
        status = 'active',
        mfa_enabled = false,
        locked_until = NULL,
        failed_login_attempts = 0
      `,
      [user.id, user.email.toLowerCase(), passwordHash],
    );
  }
}

async function seedProjectsAndTasks(projectDb: Client, taskDb: Client, cfg: Config, users: SimUser[]) {
  const managers = users.filter((u) => u.role !== 'employee');
  const projectCount = Math.max(3, Math.floor(cfg.users / 12));
  const projectIds: string[] = [];
  for (let i = 0; i < projectCount; i++) {
    const lead = managers[i % managers.length] ?? users[0]!;
    const projectId = randomUUID();
    const key = `SD${cfg.orgId.replace(/-/g, '').slice(0, 3).toUpperCase()}${String(i + 1).padStart(2, '0')}`;
    const projectRow = await projectDb.query<{ id: string }>(
      `
      INSERT INTO projects (id, organization_id, name, key, description, type, lead_id, color, is_private, status, created_by, workflow_config)
      VALUES ($1::uuid, $2::uuid, $3, $4, $5, 'scrum', $6::uuid, '#6366F1', false, 'active', $6::uuid, NULL)
      ON CONFLICT (key) DO UPDATE SET
        organization_id = EXCLUDED.organization_id,
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        lead_id = EXCLUDED.lead_id,
        status = 'active'
      RETURNING id
      `,
      [projectId, cfg.orgId, `Seed Project ${i + 1}`, key, 'Production-like seeded project', lead.id],
    );
    const persistedProjectId = projectRow.rows[0]?.id ?? projectId;
    projectIds.push(persistedProjectId);

    // Ensure every seeded user can see seeded projects in project listing.
    for (const member of users) {
      const memberRole =
        member.role === 'org_admin'
          ? 'admin'
          : member.role === 'manager'
            ? 'manager'
            : 'developer';
      await projectDb.query(
        `
        INSERT INTO project_members (project_id, user_id, role)
        VALUES ($1::uuid, $2::uuid, $3::varchar)
        ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role
        `,
        [persistedProjectId, member.id, memberRole],
      );
    }

    const boardId = randomUUID();
    const boardRow = await projectDb.query<{ id: string }>(
      `
      INSERT INTO project_boards (id, project_id, name, is_default, type, columns)
      VALUES ($1::uuid, $2::uuid, 'Default Board', true, 'scrum', '[{"name":"Todo"},{"name":"In Progress"},{"name":"Done"}]'::jsonb)
      ON CONFLICT (project_id) DO UPDATE SET
        name = EXCLUDED.name,
        is_default = EXCLUDED.is_default,
        type = EXCLUDED.type,
        columns = EXCLUDED.columns
      RETURNING id
      `,
      [boardId, persistedProjectId],
    );
    const persistedBoardId = boardRow.rows[0]?.id ?? boardId;

    const cols = ['Todo', 'In Progress', 'Done'];
    for (let p = 0; p < cols.length; p++) {
      await projectDb.query(
        `
        INSERT INTO kanban_columns (project_id, board_id, name, position, color, is_done_col, mapped_status_ids)
        VALUES ($1::uuid, $2::uuid, $3, $4, '#94A3B8', $5, '{}'::text[])
        ON CONFLICT (project_id, position) DO UPDATE SET
          board_id = EXCLUDED.board_id,
          name = EXCLUDED.name,
          color = EXCLUDED.color,
          is_done_col = EXCLUDED.is_done_col
        `,
        [persistedProjectId, persistedBoardId, cols[p], p + 1, p === 2],
      );
    }
  }

  const issueTypes = ['epic', 'story', 'task', 'bug', 'subtask'];
  const issueStatuses = ['Backlog', 'Todo', 'In Progress', 'In Review', 'Done'];
  let seq = 1;
  for (const projectId of projectIds) {
    const issueCount = Math.max(20, Math.floor(cfg.days * 1.8));
    const generatedIssueIds: string[] = [];
    for (let i = 0; i < issueCount; i++) {
      const assignee = users[i % users.length]!;
      const reporter = managers[i % managers.length] ?? users[0]!;
      const issueId = randomUUID();
      const issueType = issueTypes[i % issueTypes.length]!;
      const status = issueStatuses[Math.min(issueStatuses.length - 1, Math.floor((i / issueCount) * issueStatuses.length))]!;
      const key = `S${cfg.orgId.replace(/-/g, '').slice(0, 3).toUpperCase()}${String(seq++).padStart(5, '0')}`;
      const issueRow = await taskDb.query<{ id: string }>(
        `
        INSERT INTO issues (
          id, project_id, organization_id, key, title, description, issue_type, status, priority,
          assignee_id, reporter_id, story_points, original_est, remaining_est, time_logged, rank,
          labels, custom_fields, created_by, started_at, completed_at
        ) VALUES (
          $1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7::varchar, $8::varchar, 'Medium',
          $9::uuid, $10::uuid, $11, $12, $13, $14, $15,
          ARRAY['seeded'], '{}'::jsonb, $10::uuid,
          CASE WHEN $8::varchar IN ('In Progress','In Review','Done') THEN NOW() - INTERVAL '10 days' ELSE NULL END,
          CASE WHEN $8::varchar = 'Done' THEN NOW() - INTERVAL '2 days' ELSE NULL END
        )
        ON CONFLICT (key) DO UPDATE SET
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          status = EXCLUDED.status,
          assignee_id = EXCLUDED.assignee_id,
          reporter_id = EXCLUDED.reporter_id,
          updated_at = NOW()
        RETURNING id
        `,
        [
          issueId,
          projectId,
          cfg.orgId,
          key,
          `Seeded ${issueType} ${i + 1}`,
          'Generated by full-system seed simulation',
          issueType,
          status,
          assignee.id,
          reporter.id,
          2 + (i % 8),
          14_400,
          status === 'Done' ? 0 : 7_200,
          status === 'Done' ? 14_400 : 0,
          `U${String(i + 1).padStart(4, '0')}`,
        ],
      );
      const persistedIssueId = issueRow.rows[0]?.id ?? issueId;
      generatedIssueIds.push(persistedIssueId);
      await taskDb.query(
        `
        INSERT INTO issue_status_history (issue_id, from_status, to_status, transition_note, changed_by, changed_at)
        VALUES ($1::uuid, NULL, 'Todo', 'Seed lifecycle start', $2::uuid, NOW() - INTERVAL '9 days')
        ON CONFLICT DO NOTHING
        `,
        [persistedIssueId, reporter.id],
      );
      if (status !== 'Backlog' && status !== 'Todo') {
        await taskDb.query(
          `
          INSERT INTO issue_status_history (issue_id, from_status, to_status, transition_note, changed_by, changed_at)
          VALUES ($1::uuid, 'Todo', $3, 'Seed lifecycle progress', $2::uuid, NOW() - INTERVAL '3 days')
          ON CONFLICT DO NOTHING
          `,
          [persistedIssueId, assignee.id, status],
        );
      }
    }

    for (const user of users) {
      const issueId = pickOne(() => Math.random(), generatedIssueIds);
      await taskDb.query(
        `
        INSERT INTO worklogs (issue_id, user_id, time_spent, logged_date, comment, source)
        VALUES ($1::uuid, $2::uuid, $3, CURRENT_DATE - (($4 % 20)::int), 'Seeded productive work', 'auto')
        `,
        [issueId, user.id, 1_800 + (Math.floor(Math.random() * 4) * 900), Math.floor(Math.random() * 20)],
      );
    }
  }
}

async function seedPoliciesAndTimeline(
  cfg: Config,
  users: SimUser[],
  rng: () => number,
  timeDb: Client,
  agentDb: Client,
  reportDb: Client,
  notifDb: Client,
  adminDb: Client,
): Promise<void> {
  const orgAdmin = users.find((u) => u.role === 'org_admin') ?? users[0]!;

  const shiftId = randomUUID();
  await timeDb.query(
    `
    INSERT INTO shifts (id, organization_id, name, start_time, end_time, timezone, expected_hours, grace_period_mins, is_active)
    VALUES ($1::uuid, $2::uuid, 'Core Shift', '09:00', '17:00', 'UTC', 8, 15, true)
    ON CONFLICT (id) DO NOTHING
    `,
    [shiftId, cfg.orgId],
  );

  for (const user of users) {
    await timeDb.query(
      `
      INSERT INTO shift_assignments (organization_id, shift_id, user_id, team_id, start_date, end_date, is_active)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, CURRENT_DATE - INTERVAL '120 days', NULL, true)
      `,
      [cfg.orgId, shiftId, user.id, user.teamId],
    );
  }

  await reportDb.query(
    `
    INSERT INTO kpi_thresholds (organization_id, metric_name, warning_threshold, critical_threshold, alert_manager, alert_employee, is_active)
    VALUES
      ($1::uuid, 'productivity_pct', 70, 55, true, true, true),
      ($1::uuid, 'late_checkin_rate', 15, 25, true, false, true)
    ON CONFLICT DO NOTHING
    `,
    [cfg.orgId],
  );

  const thresholdRes = await reportDb.query<{ id: string }>(
    `SELECT id FROM kpi_thresholds WHERE organization_id = $1::uuid ORDER BY created_at ASC LIMIT 1`,
    [cfg.orgId],
  );
  const thresholdId = thresholdRes.rows[0]?.id;

  for (let day = cfg.days; day >= 1; day--) {
    const base = new Date();
    base.setUTCDate(base.getUTCDate() - day);
    base.setUTCHours(8, 45, 0, 0);
    for (const user of users) {
      const isLeave = rng() < 0.04;
      const isAbsent = !isLeave && rng() < 0.06;
      const late = !isLeave && !isAbsent && rng() < 0.2;
      if (isLeave) {
        await timeDb.query(
          `
          INSERT INTO leave_requests (organization_id, user_id, start_date, end_date, type, status, daily_fraction, reason, approved_by, approved_at)
          VALUES ($1::uuid, $2::uuid, $3::date, $3::date, 'vacation', 'approved', 1, 'Seeded leave day', $4::uuid, $5::timestamptz)
          `,
          [cfg.orgId, user.id, base.toISOString().slice(0, 10), orgAdmin.id, base.toISOString()],
        );
        continue;
      }
      if (isAbsent) continue;

      const checkIn = plusMinutes(base, late ? 35 + Math.floor(rng() * 40) : Math.floor(rng() * 15));
      const durationMins = 420 + Math.floor(rng() * 120);
      const checkOut = plusMinutes(checkIn, durationMins);
      const activeSecs = Math.floor(durationMins * 60 * (0.58 + rng() * 0.3));
      const idleSecs = Math.max(0, durationMins * 60 - activeSecs);
      const productivity = Math.max(35, Math.min(98, Math.round((activeSecs / (durationMins * 60)) * 100)));
      const sessionId = randomUUID();

      await timeDb.query(
        `
        INSERT INTO work_sessions (
          id, user_id, organization_id, status, checked_in_at, checked_out_at, effective_start_time, effective_end_time,
          total_secs, active_secs, idle_secs, effective_work_secs, effective_active_secs, effective_idle_secs,
          overtime_seconds, idle_overtime_seconds, net_overtime_seconds, productivity_pct, date, shift_id, shift_name,
          shift_timezone, shift_start_local, shift_end_local, expected_shift_secs, is_late, left_early, auto_checkout,
          location_validation_status, created_at
        ) VALUES (
          $1::uuid, $2::uuid, $3::uuid, 'completed', $4::timestamptz, $5::timestamptz, $4::timestamptz, $5::timestamptz,
          $6, $7, $8, $6, $7, $8, GREATEST(0,$6-28800), 0, GREATEST(0,$6-28800), $9, $10::date, $11::uuid, 'Core Shift',
          'UTC', '09:00', '17:00', 28800, $12, false, false, 'validated', $4::timestamptz
        )
        ON CONFLICT DO NOTHING
        `,
        [
          sessionId,
          user.id,
          cfg.orgId,
          checkIn.toISOString(),
          checkOut.toISOString(),
          durationMins * 60,
          activeSecs,
          idleSecs,
          productivity.toFixed(2),
          checkIn.toISOString().slice(0, 10),
          shiftId,
          late,
        ],
      );

      for (let i = 0; i < 4; i++) {
        const segStart = plusMinutes(checkIn, i * Math.floor(durationMins / 4));
        const segEnd = plusMinutes(segStart, Math.floor(durationMins / 6));
        const productive = i !== 2 || rng() > 0.45;
        await agentDb.query(
          `
          INSERT INTO activity_logs (
            id, user_id, work_session_id, organization_id, app_name, window_title, active_tab_url,
            activity_type, app_category, started_at, ended_at, duration_secs, recorded_at, created_at
          ) VALUES (
            $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz, $12, $10::timestamptz, $10::timestamptz
          )
          ON CONFLICT DO NOTHING
          `,
          [
            randomUUID(),
            user.id,
            sessionId,
            cfg.orgId,
            productive ? 'VS Code' : 'YouTube',
            productive ? 'Implementing feature' : 'Browsing',
            productive ? 'https://git.local/repo' : 'https://youtube.com',
            productive ? 'active' : 'idle',
            productive ? 'productive' : 'unproductive',
            segStart.toISOString(),
            segEnd.toISOString(),
            Math.floor((segEnd.getTime() - segStart.getTime()) / 1000),
          ],
        );
      }

      await reportDb.query(
        `
        INSERT INTO productivity_reports (
          user_id, organization_id, report_date, period, total_work_secs, active_secs, idle_secs, effective_work_secs,
          focus_secs, expected_shift_secs, overtime_secs, net_overtime_secs, productivity_pct, raw_productivity_score,
          policy_adjusted_productivity_score, active_ratio, focus_ratio, task_efficiency_ratio, idle_penalty,
          tasks_started, tasks_completed, tasks_overdue, story_points_completed, expected_story_points,
          estimated_hours, actual_hours, efficiency_pct, top_app, productive_app_pct, distracting_app_pct,
          attendance_status, is_late, left_early, is_holiday, is_on_leave, score_confidence, confidence_reasons,
          policy_snapshot, fairness_flags, requires_human_review, generated_at, created_at
        ) VALUES (
          $1::uuid, $2::uuid, $3::date, 'day', $4::int, $5::int, $6::int, $4::int, $5::int, 28800, GREATEST(0,$4::int-28800), GREATEST(0,$4::int-28800),
          $7::decimal, $7::decimal, $7::decimal, ($5::decimal / NULLIF($4::decimal,0)), ($5::decimal / NULLIF($4::decimal,0)), 0.8, ($6::decimal / NULLIF($4::decimal,0)),
          2, CASE WHEN $7::decimal > 70 THEN 2 ELSE 0 END, 0, CASE WHEN $7::decimal > 70 THEN 5 ELSE 1 END, 4,
          8, ROUND(($4::decimal/3600),2), CASE WHEN $7::decimal > 70 THEN 95 ELSE 60 END,
          'VS Code', CASE WHEN $7::decimal > 70 THEN 85 ELSE 45 END, CASE WHEN $7::decimal > 70 THEN 8 ELSE 40 END,
          'present', $8, false, false, false, 'medium', '[]'::jsonb, '{"shift":"core"}'::jsonb, '[]'::jsonb, false, $9::timestamptz, $9::timestamptz
        )
        ON CONFLICT (user_id, report_date) DO UPDATE SET
          productivity_pct = EXCLUDED.productivity_pct,
          active_secs = EXCLUDED.active_secs,
          idle_secs = EXCLUDED.idle_secs,
          generated_at = EXCLUDED.generated_at
        `,
        [
          user.id,
          cfg.orgId,
          checkIn.toISOString().slice(0, 10),
          durationMins * 60,
          activeSecs,
          idleSecs,
          productivity.toFixed(2),
          late,
          checkOut.toISOString(),
        ],
      );

      if (thresholdId && (late || productivity < 58)) {
        const severity = productivity < 50 ? 'critical' : 'warning';
        const alertId = randomUUID();
        await reportDb.query(
          `
          INSERT INTO kpi_alerts (id, organization_id, user_id, threshold_id, metric_name, metric_value, severity, triggered_at, resolved_at, is_resolved, created_at)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'productivity_pct', $5, $6, $7::timestamptz, NULL, false, $7::timestamptz)
          `,
          [alertId, cfg.orgId, user.id, thresholdId, productivity.toFixed(2), severity, checkOut.toISOString()],
        );
        await notifDb.query(
          `
          INSERT INTO notifications (user_id, organization_id, type, status, title, body, reference_type, reference_id, created_at)
          VALUES ($1::uuid, $2::uuid, 'kpi_alert', 'unread', 'Productivity alert', $3, 'kpi_alert', $4::uuid, $5::timestamptz)
          `,
          [user.id, cfg.orgId, `Score ${productivity}% on ${checkIn.toISOString().slice(0, 10)}`, alertId, checkOut.toISOString()],
        );
        await adminDb.query(
          `
          INSERT INTO audit_logs (organization_id, user_id, action, resource_type, resource_id, old_values, new_values, ip_address, user_agent, performed_at)
          VALUES ($1::uuid, $2::uuid, 'kpi_alert_triggered', 'kpi_alert', $3::uuid, NULL, $4::jsonb, '127.0.0.1', 'seed-script', $5::timestamptz)
          `,
          [cfg.orgId, user.id, alertId, JSON.stringify({ severity, productivity }), checkOut.toISOString()],
        );
      }
    }
  }
}

async function runCoverageBackfill(dbs: Map<DbKey, Client>, cfg: Config, userIds: string[]) {
  for (const [dbKey, client] of dbs.entries()) {
    const tables = await client.query<{ table_name: string }>(
      `
      SELECT t.table_name
      FROM information_schema.tables t
      JOIN information_schema.columns c_org
        ON c_org.table_schema=t.table_schema
       AND c_org.table_name=t.table_name
       AND c_org.column_name='organization_id'
      JOIN information_schema.columns c_created
        ON c_created.table_schema=t.table_schema
       AND c_created.table_name=t.table_name
       AND c_created.column_name='created_at'
      WHERE t.table_schema='public' AND t.table_type='BASE TABLE'
      `,
    );
    for (const row of tables.rows) {
      try {
        await client.query(
          `UPDATE public."${row.table_name}" SET created_at = GREATEST(created_at, NOW() - ($2::int || ' days')::interval) WHERE organization_id = $1::uuid`,
          [cfg.orgId, cfg.days],
        );
      } catch {
        // Best-effort coverage for heterogeneous schemas.
      }
    }
    console.log(`📦 Coverage backfill applied: ${dbKey}`);
  }
  console.log(`📌 user pool size for relational fields: ${userIds.length}`);
}

async function runSanityChecks(timeDb: Client, reportDb: Client, cfg: Config) {
  const overlap = await timeDb.query<{ overlaps: string }>(
    `
    SELECT COUNT(*)::text AS overlaps
    FROM work_sessions a
    JOIN work_sessions b
      ON a.user_id::text = b.user_id::text
     AND a.id <> b.id
     AND a.organization_id::text = b.organization_id::text
     AND tstzrange(a.checked_in_at, a.checked_out_at) && tstzrange(b.checked_in_at, b.checked_out_at)
    WHERE a.organization_id::text = $1::text
    `,
    [cfg.orgId],
  );
  const reportCount = await reportDb.query<{ cnt: string }>(
    `
    SELECT COUNT(*)::text AS cnt
    FROM productivity_reports p
    WHERE p.organization_id = $1::uuid
    `,
    [cfg.orgId],
  );
  console.log(
    `✅ overlap_sessions=${overlap.rows[0]?.overlaps ?? '0'} productivity_reports=${reportCount.rows[0]?.cnt ?? '0'}`,
  );
}

function buildConfig(): Config {
  const orgId = getArg('--org-id');
  if (!orgId) {
    throw new Error(
      'Pass --org-id=<uuid>. This seed does not target a default workspace.',
    );
  }
  const orgSize = (getArg('--org-size') ?? 'medium') as OrgSize;
  const users = getInt('--users', ORG_USER_DEFAULTS[orgSize] ?? ORG_USER_DEFAULTS.medium);
  const days = Math.min(180, Math.max(30, getInt('--days', 60)));
  const randomSeed = getInt('--seed', 1337);
  return {
    orgId,
    users,
    days,
    orgSize,
    randomSeed,
    resetSince: getArg('--reset-since'),
  };
}

async function main() {
  const cfg = buildConfig();
  const rng = mulberry32(cfg.randomSeed);
  console.log(`🚀 full-system seed org=${cfg.orgId} users=${cfg.users} days=${cfg.days} size=${cfg.orgSize} seed=${cfg.randomSeed}`);

  const dbs = await connectDbs();
  try {
    if (cfg.resetSince) {
      for (const [dbKey] of dbs.entries()) {
        const url = process.env[dbKey];
        if (url) await hardDeleteSince(dbKey, url, cfg.orgId, cfg.resetSince);
      }
    }

    const authDb = dbs.get('AUTH_DB_URL');
    const usersDb = dbs.get('USERS_DB_URL');
    const projectDb = dbs.get('PROJECTS_DB_URL');
    const taskDb = dbs.get('TASKS_DB_URL');
    const timeDb = dbs.get('TIME_DB_URL');
    const agentDb = dbs.get('AGENT_DB_URL');
    const reportDb = dbs.get('REPORTS_DB_URL');
    const notifDb = dbs.get('NOTIF_DB_URL');
    const adminDb = dbs.get('ADMIN_DB_URL');

    if (
      !usersDb ||
      !projectDb ||
      !taskDb ||
      !timeDb ||
      !agentDb ||
      !reportDb ||
      !notifDb ||
      !adminDb
    ) {
      throw new Error('Missing one or more required DB URLs. Set all *_DB_URL values.');
    }

    const users = await ensureUsers(usersDb, cfg);
    console.log(`👥 generated users=${users.length}`);
    if (authDb) {
      await ensureAuthUsers(authDb, users);
      console.log(`🔐 auth users ready (password: ${SEEDED_LOGIN_PASSWORD})`);
    } else {
      console.log('⚠️ AUTH_DB_URL not configured; seeded users will not be able to login.');
    }

    await seedProjectsAndTasks(projectDb, taskDb, cfg, users);
    console.log('🗂️ projects/tasks seeded');

    await seedPoliciesAndTimeline(cfg, users, rng, timeDb, agentDb, reportDb, notifDb, adminDb);
    console.log('⏱️ timeline simulation seeded');

    await runCoverageBackfill(dbs, cfg, users.map((u) => u.id));
    await runSanityChecks(timeDb, reportDb, cfg);

    console.log('🎉 full-system seeding complete');
  } finally {
    for (const client of dbs.values()) {
      await client.end();
    }
  }
}

main().catch((error: unknown) => {
  console.error('❌ failed:', error);
  process.exit(1);
});

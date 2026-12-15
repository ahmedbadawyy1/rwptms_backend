/**
 * Professional 2026 work year for the StrategizeIT workspace.
 *
 * Fills projects, assigned tasks, Sun–Thu check-in/out, breaks, in-session
 * apps, daily reports, and timesheets. Existing sessions and reports are kept.
 *
 *   pnpm seed:strategizeit-year
 */
import { config as loadEnv } from 'dotenv';
import { randomUUID } from 'crypto';
import { join } from 'path';
import { Client } from 'pg';

loadEnv({ path: join(__dirname, '..', '.env') });

const ORG_ID = '3aecc847-7d33-4c9d-9d26-63feefde366f';
const SHIFT_ID = '7acf9d00-4117-4597-b9f6-b480ea7c40f7';
const YEAR_START = '2026-01-01';
const YEAR_END = '2026-12-13';
const TODAY = '2026-12-13';
const CAIRO_OFFSET_HOURS = 2;

const TEAM_PROFILES: Record<string, { name: string; description: string; department: string }> = {
  '1b05d2ed-80ed-4626-a849-2d5261b382c8': {
    name: 'Platform Engineering',
    description: 'Gateway, portal, and desktop agent for Taskio.',
    department: 'Engineering',
  },
  '13921704-2fa0-48c2-bec7-155a357a6074': {
    name: 'GIS Solutions',
    description: 'Maps, parcels, and spatial delivery for client programs.',
    department: 'GIS',
  },
  'e4e00c4d-9e55-4b08-9cca-be5ccfae1336': {
    name: 'Quality Assurance',
    description: 'Release checks, regression, and attendance-policy coverage.',
    department: 'Quality',
  },
  '1ee91fe7-5617-4229-be9d-894b4f280130': {
    name: 'Client Delivery',
    description: 'Implementation, onboarding, and client rollout.',
    department: 'Delivery',
  },
  '78328ca9-b8a0-49bf-af48-6d4e312dc688': {
    name: 'Harvest Guard',
    description: 'Harvest Guard product delivery and field workflows.',
    department: 'Product',
  },
};

const HOLIDAYS: Array<[string, string]> = [
  ['2026-01-01', "New Year's Day"],
  ['2026-01-07', 'Coptic Christmas'],
  ['2026-01-25', 'Revolution Day'],
  ['2026-03-20', 'Eid al-Fitr'],
  ['2026-03-21', 'Eid al-Fitr Holiday'],
  ['2026-03-22', 'Eid al-Fitr Holiday'],
  ['2026-04-25', 'Sinai Liberation Day'],
  ['2026-05-01', 'Labour Day'],
  ['2026-05-27', 'Eid al-Adha'],
  ['2026-05-28', 'Eid al-Adha Holiday'],
  ['2026-05-29', 'Eid al-Adha Holiday'],
  ['2026-05-30', 'Eid al-Adha Holiday'],
  ['2026-06-16', 'Islamic New Year'],
  ['2026-06-30', 'June 30 Revolution'],
  ['2026-07-23', 'Revolution Day'],
  ['2026-08-26', "Prophet's Birthday"],
  ['2026-10-06', 'Armed Forces Day'],
];

type ProjectDef = {
  key: string;
  name: string;
  description: string;
  color: string;
  titles: string[];
};

const PROJECTS: ProjectDef[] = [
  {
    key: 'SZOPS',
    name: 'Taskio Platform Reliability',
    description:
      'Attendance, activity capture, and reporting reliability for the StrategizeIT workspace.',
    color: '#0F766E',
    titles: [
      'Shift overlap for Cairo office hours',
      'Check-in location validation',
      'Daily productivity report backfill',
      'Break time excluded from active hours',
      'App usage categories for the agent',
      'Timesheet week approval flow',
      'Manager attendance exceptions',
      'Idle detection during focus blocks',
    ],
  },
  {
    key: 'SZGIS',
    name: 'National GIS Atlas',
    description:
      'Parcel search, map layers, and field collection for the national atlas program.',
    color: '#1D4ED8',
    titles: [
      'Parcel search by national id',
      'Vector tile cache for district maps',
      'Field survey sync when offline',
      'Layer permissions for ministry reviewers',
      'Geocoder fallback for rural addresses',
      'Print layout for site inspection packs',
      'Boundary edit history',
      'Atlas legend and scale bar',
    ],
  },
  {
    key: 'SZBIL',
    name: 'Subscription Billing',
    description:
      'Plan entitlements, invoices, and seat changes for Taskio workspaces.',
    color: '#7C3AED',
    titles: [
      'Proration when seats change mid-cycle',
      'Invoice PDF for finance export',
      'Entitlement checks on report exports',
      'Failed payment retry notices',
      'Annual plan renewal reminders',
      'Usage snapshot for the billing period',
      'Tax line on Egyptian invoices',
      'Downgrade guard for active projects',
    ],
  },
  {
    key: 'SZMOB',
    name: 'Field Operations Mobile',
    description:
      'Mobile check-in, site photos, and task updates for field teams.',
    color: '#B45309',
    titles: [
      'Offline check-in queue',
      'Site photo attached to the task',
      'Route list for the day',
      'Barcode scan for asset visits',
      'Sync conflict on task status',
      'Low-connectivity activity capture',
      'Supervisor approval of field hours',
      'Arabic labels on the visit form',
    ],
  },
  {
    key: 'SZPRT',
    name: 'Client Delivery Portal',
    description:
      'Client-facing status, milestones, and handoff for active implementations.',
    color: '#0369A1',
    titles: [
      'Milestone timeline for the client',
      'Shared weekly status note',
      'Handoff checklist before go-live',
      'Role-based access for client reviewers',
      'Decision log on the project home',
      'File request for missing assets',
      'UAT comment thread',
      'Go-live readiness score',
    ],
  },
  {
    key: 'SZQA',
    name: 'Release Quality Program',
    description:
      'Regression, release gates, and defect triage across Taskio modules.',
    color: '#BE123C',
    titles: [
      'Regression pack for attendance',
      'Release gate on report totals',
      'Defect triage for the sprint',
      'Flaky timer test isolation',
      'Browser coverage for the board',
      'Seed data checks for empty states',
      'Permission matrix for managers',
      'Smoke path from check-in to report',
    ],
  },
];

const WORK_NOTES = [
  'Implemented the agreed slice and left it ready for review.',
  'Closed the reproduced defect and added a regression check.',
  'Updated the client flow and matched it to the sprint goal.',
  'Reviewed open items with the team and unblocked the next step.',
  'Documented the change and verified it against the acceptance notes.',
  'Paired on the edge case and covered it with a focused test.',
  'Refined the API contract and checked the portal against it.',
  'Prepared the handoff notes and walked through the demo path.',
];

const COMMENT_NOTES = [
  'Reviewed against the acceptance notes. One copy tweak left, otherwise this is ready.',
  'I reproduced this locally and the fix holds. Please take a final look before we move it to done.',
  'Scope is limited to this sprint. Follow-up work is already on the next backlog item.',
  'Checked this on the Cairo office shift. Breaks are excluded and the totals match the session.',
];

type UserRow = {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  role: string;
  department: string | null;
  job_title: string | null;
  timezone: string | null;
};

type TaskRef = {
  id: string;
  projectId: string;
  key: string;
  title: string;
  status: string;
  start: string;
  due: string;
  assigneeId: string;
};

type SqlValue = string | number | boolean | Date | null | string[] | number[];

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (cursor <= last) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

function addDays(ymd: string, days: number): string {
  const cursor = new Date(`${ymd}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

function weekday(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay();
}

function isWorkday(ymd: string): boolean {
  const day = weekday(ymd);
  return day === 0 || day <= 4;
}

function atCairo(ymd: string, minutes: number): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  const hh = Math.floor(minutes / 60);
  const mm = minutes % 60;
  return new Date(Date.UTC(y, m - 1, d, hh - CAIRO_OFFSET_HOURS, mm, 0));
}

function cairoMinutes(date: Date): number {
  const shifted = new Date(date.getTime() + CAIRO_OFFSET_HOURS * 3_600_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

function weekBounds(ymd: string): { start: string; end: string } {
  const day = weekday(ymd);
  const offsetToMon = day === 0 ? -6 : 1 - day;
  const start = addDays(ymd, offsetToMon);
  return { start, end: addDays(start, 6) };
}

function titleFor(role: string, department: string, seed: number): string {
  if (role === 'org_admin') {
    return ['Director of Delivery', 'Head of Engineering', 'Organization Admin'][seed % 3];
  }
  if (role === 'manager') {
    const map: Record<string, string> = {
      Engineering: 'Engineering Manager',
      GIS: 'GIS Lead',
      Quality: 'QA Manager',
      Delivery: 'Delivery Manager',
      Product: 'Product Manager',
    };
    return map[department] ?? 'Team Manager';
  }
  const pool: Record<string, string[]> = {
    Engineering: [
      'Software Engineer',
      'Senior Software Engineer',
      'Backend Engineer',
      'Frontend Engineer',
      'DevOps Engineer',
    ],
    GIS: ['GIS Analyst', 'GIS Developer', 'Senior GIS Specialist'],
    Quality: ['QA Engineer', 'Senior QA Engineer', 'Test Automation Engineer'],
    Delivery: ['Business Analyst', 'Implementation Consultant', 'Delivery Coordinator'],
    Product: ['Product Designer', 'Product Analyst', 'Associate Product Manager'],
  };
  const list = pool[department] ?? pool.Engineering;
  return list[seed % list.length];
}

async function insertRows(
  client: Client,
  table: string,
  columns: string[],
  rows: SqlValue[][],
  suffix = '',
  batchSize = 250,
) {
  if (rows.length === 0) return;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const values: SqlValue[] = [];
    const tuples = chunk.map((row) => {
      const placeholders = row.map((value) => {
        values.push(value);
        return `$${values.length}`;
      });
      return `(${placeholders.join(',')})`;
    });
    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')} ${suffix}`,
      values,
    );
  }
}

async function main() {
  const usersDb = new Client({ connectionString: process.env.USERS_DB_URL });
  const projectsDb = new Client({ connectionString: process.env.PROJECTS_DB_URL });
  const tasksDb = new Client({ connectionString: process.env.TASKS_DB_URL });
  const timeDb = new Client({ connectionString: process.env.TIME_DB_URL });
  const agentDb = new Client({ connectionString: process.env.AGENT_DB_URL });
  const reportsDb = new Client({ connectionString: process.env.REPORTS_DB_URL });
  const clients = [usersDb, projectsDb, tasksDb, timeDb, agentDb, reportsDb];
  for (const client of clients) await client.connect();

  try {
    const userRes = await usersDb.query<UserRow>(
      `SELECT id, email, first_name, last_name, role, department, job_title, timezone
       FROM users
       WHERE organization_id = $1
       ORDER BY role DESC, email`,
      [ORG_ID],
    );
    const users = userRes.rows;
    if (users.length === 0) throw new Error('No StrategizeIT users found');
    await usersDb.query(
      `UPDATE users SET status = 'active', updated_at = now()
       WHERE organization_id = $1 AND status <> 'active'`,
      [ORG_ID],
    );
    const admin = users.find((u) => u.role === 'org_admin') ?? users[0];
    console.log(`Users: ${users.length}`);

    await shapeDirectory(usersDb, users);
    await shapeShift(timeDb);
    await seedHolidays(timeDb);
    const leaveDays = await seedLeave(timeDb, users, admin.id);
    const tasksByUser = await seedProjectsAndTasks(projectsDb, tasksDb, users, admin.id);
    await ensureTasksForEveryone(projectsDb, tasksDb, users, tasksByUser, admin.id);

    const existingSessions = await timeDb.query<{ user_id: string; date: string }>(
      `SELECT user_id, date::text AS date
       FROM work_sessions
       WHERE organization_id = $1`,
      [ORG_ID],
    );
    const sessionDays = new Set(existingSessions.rows.map((r) => `${r.user_id}|${r.date}`));

    const existingReports = await reportsDb.query<{ user_id: string; report_date: string }>(
      `SELECT user_id, report_date::text AS report_date
       FROM productivity_reports
       WHERE organization_id = $1`,
      [ORG_ID],
    );
    const reportDays = new Set(
      existingReports.rows.map((r) => `${r.user_id}|${r.report_date}`),
    );

    const dates = eachDate(YEAR_START, YEAR_END);

    const sessionRows: SqlValue[][] = [];
    const breakRows: SqlValue[][] = [];
    const activityRows: SqlValue[][] = [];
    const worklogRows: SqlValue[][] = [];
    const taskSessionRows: SqlValue[][] = [];
    const reportRows: SqlValue[][] = [];

    let createdSessions = 0;
    for (const user of users) {
      const rng = mulberry32(hashSeed(user.id));
      const mine = tasksByUser.get(user.id) ?? [];
      const gis = (user.department ?? '').toLowerCase().includes('gis');
      for (const day of dates) {
        if (sessionDays.has(`${user.id}|${day}`)) continue;
        const built = buildWorkday(user, day, rng, mine, gis, admin.id);
        sessionRows.push(built.session);
        breakRows.push(...built.breaks);
        activityRows.push(...built.activity);
        if (built.worklog) worklogRows.push(built.worklog);
        if (built.taskSession) taskSessionRows.push(built.taskSession);
        if (!reportDays.has(`${user.id}|${day}`)) reportRows.push(built.report);
        sessionDays.add(`${user.id}|${day}`);
        createdSessions += 1;
      }
    }

    console.log(
      `New days: ${createdSessions} sessions, ${activityRows.length} app segments, ${reportRows.length} reports`,
    );

    await insertRows(
      timeDb,
      'work_sessions',
      [
        'id', 'user_id', 'organization_id', 'status', 'checked_in_at', 'checked_out_at',
        'effective_start_time', 'effective_end_time', 'total_secs', 'active_secs', 'idle_secs',
        'effective_work_secs', 'effective_active_secs', 'effective_idle_secs',
        'overtime_seconds', 'idle_overtime_seconds', 'net_overtime_seconds', 'productivity_pct',
        'date', 'shift_id', 'shift_name', 'shift_timezone', 'shift_start_local', 'shift_end_local',
        'expected_shift_secs', 'is_late', 'left_early', 'auto_checkout',
        'check_in_lat', 'check_in_lng', 'check_out_lat', 'check_out_lng',
        'location_validation_status', 'ip_address', 'agent_version', 'created_at',
      ],
      sessionRows,
    );
    await insertRows(
      timeDb,
      'work_session_breaks',
      ['id', 'work_session_id', 'break_type', 'started_at', 'ended_at', 'duration_secs', 'created_at'],
      breakRows,
    );
    await insertRows(
      timeDb,
      'task_sessions',
      [
        'id', 'task_id', 'user_id', 'status', 'started_at', 'ended_at',
        'duration_secs', 'accumulated_secs', 'notes', 'created_at', 'updated_at',
      ],
      taskSessionRows,
    );
    await insertRows(
      tasksDb,
      'worklogs',
      ['id', 'issue_id', 'user_id', 'time_spent', 'logged_date', 'comment', 'source', 'created_at'],
      worklogRows,
    );
    await insertRows(
      agentDb,
      'activity_logs',
      [
        'id', 'user_id', 'work_session_id', 'organization_id', 'app_name', 'window_title',
        'active_tab_url', 'activity_type', 'app_category', 'started_at', 'ended_at',
        'duration_secs', 'recorded_at', 'created_at',
      ],
      activityRows,
      'ON CONFLICT (user_id, app_name, started_at) DO NOTHING',
      200,
    );
    await insertRows(
      reportsDb,
      'productivity_reports',
      [
        'id', 'user_id', 'organization_id', 'report_date', 'period',
        'total_work_secs', 'active_secs', 'idle_secs', 'effective_work_secs', 'focus_secs',
        'expected_shift_secs', 'overtime_secs', 'net_overtime_secs',
        'productivity_pct', 'raw_productivity_score', 'policy_adjusted_productivity_score',
        'active_ratio', 'focus_ratio', 'tasks_completed', 'actual_hours', 'estimated_hours',
        'top_app', 'productive_app_pct', 'distracting_app_pct',
        'attendance_status', 'is_late', 'left_early', 'is_holiday', 'is_on_leave',
        'score_confidence', 'generated_at',
      ],
      reportRows,
      'ON CONFLICT (user_id, report_date) DO NOTHING',
    );

    const backfilled = await backfillExistingSessions(timeDb, agentDb, users, tasksByUser);
    console.log(`Backfilled apps/breaks on ${backfilled} existing sessions`);

    const summaries = await refreshAppSummaries(agentDb, reportsDb);
    console.log(`App usage summaries inserted: ${summaries}`);

    await refreshIssueTime(tasksDb);
    const filledReports = await fillMissingReports(timeDb, reportsDb);
    console.log(`Reports added for days that already had a check-in: ${filledReports}`);
    const periods = await seedTimesheets(tasksDb, timeDb, admin.id);
    console.log(`Timesheet periods touched: ${periods}`);
    const screenshotsDb = new Client({ connectionString: process.env.SCREENSHOTS_DB_URL });
    const notifDb = new Client({ connectionString: process.env.NOTIF_DB_URL });
    await screenshotsDb.connect();
    await notifDb.connect();
    try {
      const extras = await seedDailyExtras(timeDb, reportsDb, screenshotsDb, notifDb, users);
      console.log(
        `Daily extras — screenshots ${extras.screenshots}, notifications ${extras.notifications}, standups ${extras.standups}`,
      );
    } finally {
      await screenshotsDb.end();
      await notifDb.end();
    }
    console.log('StrategizeIT 2026 professional data is in place.');
  } finally {
    for (const client of clients) await client.end();
  }
}

async function shapeDirectory(usersDb: Client, users: UserRow[]) {
  for (const [id, profile] of Object.entries(TEAM_PROFILES)) {
    await usersDb.query(
      `UPDATE teams SET name = $1, description = $2, updated_at = now()
       WHERE id = $3 AND organization_id = $4`,
      [profile.name, profile.description, id, ORG_ID],
    );
  }

  const memberRes = await usersDb.query<{ user_id: string; team_id: string }>(
    `SELECT tm.user_id, tm.team_id
     FROM team_members tm
     JOIN teams t ON t.id = tm.team_id
     WHERE t.organization_id = $1`,
    [ORG_ID],
  );
  const teamByUser = new Map(memberRes.rows.map((r) => [r.user_id, r.team_id]));
  const teamIds = Object.keys(TEAM_PROFILES);
  let cursor = 0;
  for (const user of users) {
    if (!teamByUser.has(user.id)) {
      const teamId = teamIds[cursor % teamIds.length];
      cursor += 1;
      await usersDb.query(
        `INSERT INTO team_members (id, team_id, user_id, joined_at)
         SELECT $1, $2, $3, '2026-01-04'
         WHERE NOT EXISTS (
           SELECT 1 FROM team_members existing WHERE existing.user_id = $3
         )`,
        [randomUUID(), teamId, user.id],
      );
      teamByUser.set(user.id, teamId);
    }
    const teamId = teamByUser.get(user.id)!;
    const department = TEAM_PROFILES[teamId]?.department ?? 'Engineering';
    user.department = user.department?.trim() || department;
    const seed = hashSeed(user.id);
    const title = user.job_title?.trim() || titleFor(user.role, user.department, seed);
    user.job_title = title;
    const timezone =
      !user.timezone || user.timezone === 'UTC' ? 'Africa/Cairo' : user.timezone;
    await usersDb.query(
      `UPDATE users
       SET department = COALESCE(NULLIF(department, ''), $2),
           job_title = COALESCE(NULLIF(job_title, ''), $3),
           timezone = CASE WHEN timezone IS NULL OR timezone = '' OR timezone = 'UTC' THEN $4 ELSE timezone END,
           updated_at = now()
       WHERE id = $1`,
      [user.id, department, title, timezone],
    );
  }
  console.log('Directory, teams, titles, and Cairo timezone updated');
}

async function shapeShift(timeDb: Client) {
  await timeDb.query(
    `UPDATE shifts
     SET name = 'Cairo Office',
         start_time = '09:00',
         end_time = '17:00',
         timezone = 'Africa/Cairo',
         expected_hours = 8,
         grace_period_mins = 10,
         workdays = '{0,1,2,3,4}',
         is_active = true,
         updated_at = now()
     WHERE id = $1 AND organization_id = $2`,
    [SHIFT_ID, ORG_ID],
  );
}

async function seedHolidays(timeDb: Client) {
  const rows: SqlValue[][] = HOLIDAYS.map(([date, name]) => [
    randomUUID(),
    ORG_ID,
    date,
    name,
    'EG',
    false,
  ]);
  await insertRows(
    timeDb,
    'holiday_calendar',
    ['id', 'organization_id', 'date', 'name', 'region', 'is_working_day'],
    rows,
    'ON CONFLICT (organization_id, date, region) DO NOTHING',
  );
}

async function seedLeave(timeDb: Client, users: UserRow[], adminId: string) {
  const existing = await timeDb.query<{ user_id: string }>(
    `SELECT DISTINCT user_id FROM leave_requests WHERE organization_id = $1`,
    [ORG_ID],
  );
  const already = new Set(existing.rows.map((r) => r.user_id));
  const employees = users.filter((u) => u.role === 'employee');
  const special = new Map<string, { start: string; end: string; type: string; reason: string }>();
  if (employees[0]) {
    special.set(employees[0].id, {
      start: '2026-12-10',
      end: '2026-12-16',
      type: 'vacation',
      reason: 'Annual leave after the November release.',
    });
  }
  if (employees[1]) {
    special.set(employees[1].id, {
      start: '2026-12-08',
      end: '2026-12-09',
      type: 'sick',
      reason: 'Sick leave, cleared to return Thursday.',
    });
  }

  const rows: SqlValue[][] = [];
  const covered = new Set<string>();
  for (const user of users) {
    if (already.has(user.id)) {
      const prior = await timeDb.query<{ start_date: string; end_date: string }>(
        `SELECT start_date::text, end_date::text
         FROM leave_requests
         WHERE organization_id = $1 AND user_id = $2 AND status = 'approved'`,
        [ORG_ID, user.id],
      );
      for (const leave of prior.rows) {
        for (const day of eachDate(leave.start_date, leave.end_date)) {
          covered.add(`${user.id}|${day}`);
        }
      }
      continue;
    }
    const chosen = special.get(user.id) ?? plannedLeave(user.id);
    rows.push([
      randomUUID(),
      ORG_ID,
      user.id,
      chosen.start,
      chosen.end,
      chosen.type,
      'approved',
      '1.00',
      chosen.reason,
      'Approved. Coverage is arranged with the team.',
      adminId,
      atCairo(chosen.start, 10 * 60),
    ]);
    for (const day of eachDate(chosen.start, chosen.end)) {
      covered.add(`${user.id}|${day}`);
    }
  }
  await insertRows(
    timeDb,
    'leave_requests',
    [
      'id', 'organization_id', 'user_id', 'start_date', 'end_date', 'type', 'status',
      'daily_fraction', 'reason', 'manager_note', 'approved_by', 'approved_at',
    ],
    rows,
  );
  console.log(`Leave requests added: ${rows.length}`);
  return covered;
}

function plannedLeave(userId: string): { start: string; end: string; type: string; reason: string } {
  const seed = hashSeed(userId);
  const months = ['2026-02', '2026-03', '2026-05', '2026-06', '2026-08', '2026-09'];
  const month = months[seed % months.length];
  const day = String(4 + (seed % 16)).padStart(2, '0');
  let start = `${month}-${day}`;
  while (!isWorkday(start)) start = addDays(start, 1);
  return {
    start,
    end: addDays(start, 3),
    type: seed % 5 === 0 ? 'personal' : 'vacation',
    reason: seed % 5 === 0 ? 'Personal day arranged with the manager.' : 'Scheduled annual leave.',
  };
}

async function ensureIssueTrail(
  tasksDb: Client,
  issues: Array<{
    id: string;
    status: string;
    assignee_id: string | null;
    start_date: string | null;
  }>,
  adminId: string,
) {
  const existing = await tasksDb.query<{ count: string }>(
    `SELECT count(*)::text AS count
     FROM issue_activity a
     JOIN issues i ON i.id = a.issue_id
     WHERE i.key ~ '^(SZOPS|SZGIS|SZBIL|SZMOB|SZPRT|SZQA)-'`,
  );
  if (Number(existing.rows[0]?.count ?? 0) > 0) return;
  const comments: SqlValue[][] = [];
  const activity: SqlValue[][] = [];
  issues.forEach((issue, index) => {
    const actor = issue.assignee_id ?? adminId;
    const when = atCairo(issue.start_date ?? '2026-01-04', 9 * 60 + (index % 40));
    activity.push([
      randomUUID(),
      issue.id,
      adminId,
      'created',
      JSON.stringify({ source: 'delivery-plan' }),
      when,
    ]);
    if (issue.status !== 'todo') {
      activity.push([
        randomUUID(),
        issue.id,
        actor,
        'status_changed',
        JSON.stringify({ from: 'todo', to: issue.status }),
        atCairo(issue.start_date ?? '2026-01-04', 11 * 60),
      ]);
    }
    if (issue.status === 'in_progress' || issue.status === 'review') {
      const commentedAt = atCairo('2026-12-09', 11 * 60 + (index % 30));
      comments.push([
        randomUUID(),
        issue.id,
        actor,
        COMMENT_NOTES[index % COMMENT_NOTES.length],
        commentedAt,
        commentedAt,
      ]);
    }
  });
  await insertRows(
    tasksDb,
    'issue_comments',
    ['id', 'issue_id', 'user_id', 'content', 'created_at', 'updated_at'],
    comments,
  );
  await insertRows(
    tasksDb,
    'issue_activity',
    ['id', 'issue_id', 'actor_user_id', 'action', 'payload', 'created_at'],
    activity,
  );
  console.log(`Issue comments: ${comments.length}, activity events: ${activity.length}`);
}

async function ensureTasksForEveryone(
  projectsDb: Client,
  tasksDb: Client,
  users: UserRow[],
  tasksByUser: Map<string, TaskRef[]>,
  adminId: string,
) {
  const project = await projectsDb.query<{ id: string }>(
    `SELECT id FROM projects WHERE key = 'SZOPS' LIMIT 1`,
  );
  const projectId = project.rows[0]?.id;
  if (!projectId) return;
  const seq = await projectsDb.query<{ last_issue_number: number }>(
    `SELECT last_issue_number FROM project_key_sequences WHERE project_id = $1`,
    [projectId],
  );
  let n = Number(seq.rows[0]?.last_issue_number ?? 0);
  const issueRows: SqlValue[][] = [];
  const memberRows: SqlValue[][] = [];
  for (const user of users) {
    if ((tasksByUser.get(user.id) ?? []).length > 0) continue;
    n += 1;
    const id = randomUUID();
    const title = `Delivery work for ${user.first_name} ${user.last_name}`.trim();
    const ref: TaskRef = {
      id,
      projectId,
      key: `SZOPS-${n}`,
      title,
      status: 'in_progress',
      start: YEAR_START,
      due: YEAR_END,
      assigneeId: user.id,
    };
    tasksByUser.set(user.id, [ref]);
    issueRows.push(issueTuple({
      id,
      projectId,
      key: ref.key,
      title,
      description: `Year-long delivery assignments for ${user.first_name}.`,
      issueType: 'task',
      status: 'in_progress',
      priority: 'Medium',
      assigneeId: user.id,
      reporterId: adminId,
      epicId: null,
      sprintId: null,
      points: 5,
      start: YEAR_START,
      due: YEAR_END,
      labels: ['delivery'],
      rank: n,
    }));
    memberRows.push([randomUUID(), projectId, user.id, 'developer', atCairo(YEAR_START, 9 * 60)]);
  }
  await insertRows(
    tasksDb,
    'issues',
    [
      'id', 'project_id', 'organization_id', 'key', 'title', 'description', 'issue_type', 'status',
      'priority', 'assignee_id', 'reporter_id', 'epic_id', 'sprint_id', 'story_points',
      'original_est', 'remaining_est', 'time_logged', 'rank', 'due_date', 'start_date',
      'baseline_start_date', 'baseline_due_date', 'labels', 'custom_fields',
      'started_at', 'completed_at', 'resolution', 'created_by', 'created_at', 'updated_at',
    ],
    issueRows,
  );
  await insertRows(
    projectsDb,
    'project_members',
    ['id', 'project_id', 'user_id', 'role', 'joined_at'],
    memberRows,
    'ON CONFLICT (project_id, user_id) DO NOTHING',
  );
  if (issueRows.length > 0) {
    await projectsDb.query(
      `UPDATE project_key_sequences SET last_issue_number = $2 WHERE project_id = $1`,
      [projectId, n],
    );
    console.log(`Assigned a year task to ${issueRows.length} people who had none`);
  }
}

async function seedProjectsAndTasks(
  projectsDb: Client,
  tasksDb: Client,
  users: UserRow[],
  adminId: string,
): Promise<Map<string, TaskRef[]>> {
  const byUser = new Map<string, TaskRef[]>();
  const existing = await projectsDb.query<{ id: string; key: string }>(
    `SELECT id, key FROM projects WHERE key = ANY($1::text[])`,
    [PROJECTS.map((p) => p.key)],
  );
    if (existing.rows.length === PROJECTS.length) {
    const ids = existing.rows.map((r) => r.id);
    const issueCount = await tasksDb.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM issues WHERE project_id = ANY($1::text[]) AND deleted_at IS NULL`,
      [ids],
    );
    if (Number(issueCount.rows[0]?.count ?? 0) === 0) {
      console.log('Projects exist without tasks; creating the delivery plan');
    } else {
    const issues = await tasksDb.query<{
      id: string;
      project_id: string;
      key: string;
      title: string;
      status: string;
      assignee_id: string | null;
      start_date: string | null;
      due_date: string | null;
    }>(
      `SELECT id, project_id, key, title, status, assignee_id, start_date::text, due_date::text
       FROM issues
       WHERE project_id = ANY($1::text[]) AND deleted_at IS NULL AND assignee_id IS NOT NULL`,
      [ids],
    );
    for (const issue of issues.rows) {
      if (!issue.assignee_id || !issue.start_date || !issue.due_date) continue;
      const list = byUser.get(issue.assignee_id) ?? [];
      list.push({
        id: issue.id,
        projectId: issue.project_id,
        key: issue.key,
        title: issue.title,
        status: issue.status,
        start: issue.start_date,
        due: issue.due_date,
        assigneeId: issue.assignee_id,
      });
      byUser.set(issue.assignee_id, list);
    }
    console.log(`Projects already present, loaded ${issues.rows.length} assigned tasks`);
    const keyMax = await tasksDb.query<{ project_id: string; max_n: number }>(
      `SELECT project_id, MAX(CAST(split_part(key, '-', 2) AS int))::int AS max_n
       FROM issues
       WHERE key ~ '^(SZOPS|SZGIS|SZBIL|SZMOB|SZPRT|SZQA)-[0-9]+$'
       GROUP BY project_id`,
    );
    for (const row of keyMax.rows) {
      await projectsDb.query(
        `UPDATE project_key_sequences SET last_issue_number = $2 WHERE project_id = $1`,
        [row.project_id, row.max_n],
      );
    }
    await ensureIssueTrail(tasksDb, issues.rows, adminId);
    return byUser;
    }
  }

  const projectIds = new Map<string, string>();
  const sprintByProject = new Map<string, { done: string; active: string }>();
  const epicByProject = new Map<string, string>();

  for (const def of PROJECTS) {
    const found = existing.rows.find((r) => r.key === def.key);
    const projectId = found?.id ?? randomUUID();
    projectIds.set(def.key, projectId);
    if (!found) {
      const lead = users.find((u) => u.role === 'manager') ?? adminIdUser(users, adminId);
      await projectsDb.query(
        `INSERT INTO projects (
           id, organization_id, name, key, description, start_date, target_date,
           estimated_hours, type, lead_id, color, is_private, status, created_by, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,'2026-01-04','2026-12-18', 2400, 'scrum', $6, $7, false, 'active', $8, '2026-01-04', now()
         )`,
        [projectId, ORG_ID, def.name, def.key, def.description, lead.id, def.color, adminId],
      );
      await projectsDb.query(
        `INSERT INTO project_key_sequences (project_id, last_issue_number) VALUES ($1, 0)`,
        [projectId],
      );
      const boardId = randomUUID();
      const columns = [
        { id: randomUUID(), name: 'To Do', color: '#6B7280', position: 1, isDoneCol: false, mappedStatusIds: ['todo'] },
        { id: randomUUID(), name: 'In Progress', color: '#2563EB', position: 2, isDoneCol: false, mappedStatusIds: ['in_progress'] },
        { id: randomUUID(), name: 'Review', color: '#D97706', position: 3, isDoneCol: false, mappedStatusIds: ['review'] },
        { id: randomUUID(), name: 'Done', color: '#059669', position: 4, isDoneCol: true, mappedStatusIds: ['done'] },
      ];
      await projectsDb.query(
        `INSERT INTO project_boards (id, project_id, name, is_default, type, columns)
         VALUES ($1, $2, 'Delivery Board', true, 'scrum', $3::jsonb)`,
        [boardId, projectId, JSON.stringify(columns)],
      );
      for (const column of columns) {
        await projectsDb.query(
          `INSERT INTO kanban_columns (id, project_id, board_id, name, position, color, is_done_col, mapped_status_ids)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [column.id, projectId, boardId, column.name, column.position, column.color, column.isDoneCol, column.mappedStatusIds],
        );
      }
      const doneSprint = randomUUID();
      const activeSprint = randomUUID();
      await projectsDb.query(
        `INSERT INTO sprints (id, project_id, name, goal, status, start_date, end_date, started_at, completed_at, created_by, created_at)
         VALUES ($1,$2,'Sprint 23','Close the November delivery','completed','2026-11-22','2026-12-03',$3,$4,$5,'2026-11-22')`,
        [doneSprint, projectId, atCairo('2026-11-22', 9 * 60), atCairo('2026-12-03', 17 * 60), adminId],
      );
      await projectsDb.query(
        `INSERT INTO sprints (id, project_id, name, goal, status, start_date, end_date, started_at, created_by, created_at)
         VALUES ($1,$2,'Sprint 24','Ship the December client increment','active','2026-12-07','2026-12-18',$3,$4,'2026-12-07')`,
        [activeSprint, projectId, atCairo('2026-12-07', 9 * 60), adminId],
      );
      sprintByProject.set(def.key, { done: doneSprint, active: activeSprint });
    }
  }

  const memberRows: SqlValue[][] = [];
  for (const def of PROJECTS) {
    const projectId = projectIds.get(def.key)!;
    for (const user of users) {
      const role = user.role === 'org_admin' ? 'admin' : user.role === 'manager' ? 'manager' : 'developer';
      memberRows.push([randomUUID(), projectId, user.id, role, atCairo('2026-01-04', 9 * 60)]);
    }
  }
  await insertRows(
    projectsDb,
    'project_members',
    ['id', 'project_id', 'user_id', 'role', 'joined_at'],
    memberRows,
    'ON CONFLICT (project_id, user_id) DO NOTHING',
  );

  const phases = [
    { start: '2026-01-04', due: '2026-03-31', status: 'done', sprint: 'none' as const },
    { start: '2026-04-01', due: '2026-06-30', status: 'done', sprint: 'none' as const },
    { start: '2026-07-01', due: '2026-09-30', status: 'done', sprint: 'none' as const },
    { start: '2026-10-01', due: '2026-11-30', status: 'done', sprint: 'done' as const },
    { start: '2026-12-01', due: '2026-12-18', status: 'in_progress', sprint: 'active' as const },
  ];

  const issueRows: SqlValue[][] = [];
  const commentRows: SqlValue[][] = [];
  const activityIssueRows: SqlValue[][] = [];
  const counters = new Map<string, number>();

  for (const def of PROJECTS) {
    const projectId = projectIds.get(def.key)!;
    const epicId = randomUUID();
    epicByProject.set(def.key, epicId);
    const epicNum = nextNumber(counters, def.key);
    issueRows.push(issueTuple({
      id: epicId,
      projectId,
      key: `${def.key}-${epicNum}`,
      title: `${def.name} delivery`,
      description: def.description,
      issueType: 'epic',
      status: 'in_progress',
      priority: 'High',
      assigneeId: adminId,
      reporterId: adminId,
      epicId: null,
      sprintId: sprintByProject.get(def.key)?.active ?? null,
      points: 0,
      start: '2026-01-04',
      due: '2026-12-18',
      labels: ['epic'],
      rank: epicNum,
    }));
  }

  users.forEach((user, index) => {
    const home = PROJECTS[index % PROJECTS.length];
    const second = PROJECTS[(index + 3) % PROJECTS.length];
    const homes = [home, home, second, second, home];
    phases.forEach((phase, phaseIndex) => {
      const def = homes[phaseIndex];
      const projectId = projectIds.get(def.key)!;
      const n = nextNumber(counters, def.key);
      const id = randomUUID();
      const title = def.titles[(index + phaseIndex) % def.titles.length];
      const status = phase.status === 'in_progress' && index % 4 === 3 ? 'review' : phase.status;
      const issueType = index % 7 === 0 ? 'bug' : index % 3 === 0 ? 'story' : 'task';
      const sprints = sprintByProject.get(def.key);
      const sprintId =
        phase.sprint === 'active' ? sprints?.active ?? null : phase.sprint === 'done' ? sprints?.done ?? null : null;
      const ref: TaskRef = {
        id,
        projectId,
        key: `${def.key}-${n}`,
        title,
        status,
        start: phase.start,
        due: phase.due,
        assigneeId: user.id,
      };
      const list = byUser.get(user.id) ?? [];
      list.push(ref);
      byUser.set(user.id, list);
      issueRows.push(issueTuple({
        id,
        projectId,
        key: ref.key,
        title,
        description: `${title} for ${def.name}. Owned by ${user.first_name} ${user.last_name} during this delivery window.`,
        issueType,
        status,
        priority: phaseIndex === 4 ? 'High' : 'Medium',
        assigneeId: user.id,
        reporterId: adminId,
        epicId: epicByProject.get(def.key) ?? null,
        sprintId,
        points: [5, 8, 8, 5, 3][phaseIndex],
        start: phase.start,
        due: phase.due,
        labels: [def.key === 'SZGIS' ? 'gis' : def.key === 'SZQA' ? 'qa' : 'delivery'],
        rank: n,
      }));
      activityIssueRows.push([
        randomUUID(),
        id,
        adminId,
        'created',
        JSON.stringify({ source: 'delivery-plan' }),
        atCairo(phase.start, 9 * 60 + (index % 40)),
      ]);
      if (status === 'done' || status === 'review' || status === 'in_progress') {
        activityIssueRows.push([
          randomUUID(),
          id,
          user.id,
          'status_changed',
          JSON.stringify({ from: 'todo', to: status }),
          atCairo(phase.start, 11 * 60),
        ]);
      }
      if (status === 'in_progress' || status === 'review') {
        const commentedAt = atCairo('2026-12-09', 11 * 60 + (index % 30));
        commentRows.push([
          randomUUID(),
          id,
          user.id,
          COMMENT_NOTES[(index + phaseIndex) % COMMENT_NOTES.length],
          commentedAt,
          commentedAt,
        ]);
      }
    });
    if (index % 2 === 0) {
      const def = second;
      const projectId = projectIds.get(def.key)!;
      const n = nextNumber(counters, def.key);
      const id = randomUUID();
      const title = `Prepare ${def.titles[(index + 1) % def.titles.length]}`;
      issueRows.push(issueTuple({
        id,
        projectId,
        key: `${def.key}-${n}`,
        title,
        description: `Backlog item for the next increment of ${def.name}.`,
        issueType: 'task',
        status: 'todo',
        priority: 'Low',
        assigneeId: user.id,
        reporterId: adminId,
        epicId: epicByProject.get(def.key) ?? null,
        sprintId: null,
        points: 3,
        start: '2027-01-04',
        due: '2027-01-29',
        labels: ['backlog'],
        rank: n,
      }));
    }
  });

  await insertRows(
    tasksDb,
    'issues',
    [
      'id', 'project_id', 'organization_id', 'key', 'title', 'description', 'issue_type', 'status',
      'priority', 'assignee_id', 'reporter_id', 'epic_id', 'sprint_id', 'story_points',
      'original_est', 'remaining_est', 'time_logged', 'rank', 'due_date', 'start_date',
      'baseline_start_date', 'baseline_due_date', 'labels', 'custom_fields',
      'started_at', 'completed_at', 'resolution', 'created_by', 'created_at', 'updated_at',
    ],
    issueRows,
  );
  await insertRows(
    tasksDb,
    'issue_comments',
    ['id', 'issue_id', 'user_id', 'content', 'created_at', 'updated_at'],
    commentRows,
  );
  await insertRows(
    tasksDb,
    'issue_activity',
    ['id', 'issue_id', 'actor_user_id', 'action', 'payload', 'created_at'],
    activityIssueRows,
  );
  for (const [key, count] of counters) {
    await projectsDb.query(
      `UPDATE project_key_sequences SET last_issue_number = $2 WHERE project_id = $1`,
      [projectIds.get(key), count],
    );
  }
  console.log(`Created ${PROJECTS.length} projects and ${issueRows.length} issues`);
  return byUser;
}

function adminIdUser(users: UserRow[], adminId: string): UserRow {
  return users.find((u) => u.id === adminId) ?? users[0];
}

function nextNumber(counters: Map<string, number>, key: string): number {
  const n = (counters.get(key) ?? 0) + 1;
  counters.set(key, n);
  return n;
}

function issueTuple(input: {
  id: string;
  projectId: string;
  key: string;
  title: string;
  description: string;
  issueType: string;
  status: string;
  priority: string;
  assigneeId: string;
  reporterId: string;
  epicId: string | null;
  sprintId: string | null;
  points: number;
  start: string;
  due: string;
  labels: string[];
  rank: number;
}): SqlValue[] {
  const started = input.status === 'todo' ? null : atCairo(input.start, 9 * 60);
  const completed = input.status === 'done' ? atCairo(input.due, 16 * 60) : null;
  return [
    input.id,
    input.projectId,
    ORG_ID,
    input.key,
    input.title,
    input.description,
    input.issueType,
    input.status,
    input.priority,
    input.assigneeId,
    input.reporterId,
    input.epicId,
    input.sprintId,
    input.points,
    8 * 3600,
    input.status === 'done' ? 0 : 8 * 3600,
    0,
    `0|${String(input.rank).padStart(6, '0')}`,
    input.due,
    input.start,
    input.start,
    input.due,
    input.labels,
    '{}',
    started,
    completed,
    input.status === 'done' ? 'Done' : null,
    input.reporterId,
    atCairo(input.start, 9 * 60),
    completed ?? atCairo(input.start, 9 * 60),
  ];
}

type BuiltDay = {
  session: SqlValue[];
  breaks: SqlValue[][];
  activity: SqlValue[][];
  worklog: SqlValue[] | null;
  taskSession: SqlValue[] | null;
  report: SqlValue[];
};

function buildWorkday(
  user: UserRow,
  day: string,
  rng: () => number,
  tasks: TaskRef[],
  gis: boolean,
  _adminId: string,
): BuiltDay {
  const lateRoll = rng();
  let checkInMin = 8 * 60 + 50 + Math.floor(rng() * 18);
  if (lateRoll > 0.9) checkInMin = 9 * 60 + 16 + Math.floor(rng() * 25);
  else if (lateRoll > 0.78) checkInMin = 9 * 60 + 8 + Math.floor(rng() * 6);
  const early = rng() < 0.07;
  const overtime = !early && rng() < 0.14;
  let checkOutMin = 17 * 60 + 8 + Math.floor(rng() * 40);
  if (early) checkOutMin = 16 * 60 + 20 + Math.floor(rng() * 25);
  if (overtime) checkOutMin = 17 * 60 + 50 + Math.floor(rng() * 40);

  const checkIn = atCairo(day, checkInMin);
  const checkOut = atCairo(day, checkOutMin);
  const lunchStartMin = 12 * 60 + 55 + Math.floor(rng() * 20);
  const lunchDur = 42 + Math.floor(rng() * 14);
  const lunchStart = atCairo(day, lunchStartMin);
  const lunchEnd = atCairo(day, lunchStartMin + lunchDur);
  const breaks: SqlValue[][] = [[
    randomUUID(),
    '',
    'lunch',
    lunchStart,
    lunchEnd,
    lunchDur * 60,
    lunchStart,
  ]];
  let coffeeStart: Date | null = null;
  let coffeeEnd: Date | null = null;
  if (!early) {
    const coffeeStartMin = 15 * 60 + 40 + Math.floor(rng() * 15);
    const coffeeDur = 10 + Math.floor(rng() * 6);
    if (coffeeStartMin + coffeeDur < checkOutMin - 10) {
      coffeeStart = atCairo(day, coffeeStartMin);
      coffeeEnd = atCairo(day, coffeeStartMin + coffeeDur);
      breaks.push([
        randomUUID(),
        '',
        'break',
        coffeeStart,
        coffeeEnd,
        coffeeDur * 60,
        coffeeStart,
      ]);
    }
  }

  const sessionId = randomUUID();
  breaks.forEach((row) => {
    row[1] = sessionId;
  });
  const wall = Math.round((checkOut.getTime() - checkIn.getTime()) / 1000);
  const breakSecs = breaks.reduce((sum, row) => sum + Number(row[5]), 0);
  const effective = Math.max(0, wall - breakSecs);
  const activeRatio = 0.78 + rng() * 0.14;
  const active = Math.round(effective * activeRatio);
  const idle = effective - active;
  const expected = 8 * 3600;
  const overtimeSecs = Math.max(0, effective - expected);
  const productivity = Math.round(activeRatio * 1000) / 10;
  const isLate = checkInMin > 9 * 60 + 10;
  const leftEarly = checkOutMin < 16 * 60 + 50;

  const intervals: Array<[Date, Date]> = [];
  const points = [checkIn, lunchStart, lunchEnd, coffeeStart, coffeeEnd, checkOut].filter(
    (v): v is Date => v instanceof Date,
  );
  const markers = [checkIn, lunchStart, lunchEnd];
  if (coffeeStart && coffeeEnd) markers.push(coffeeStart, coffeeEnd);
  markers.push(checkOut);
  markers.sort((a, b) => a.getTime() - b.getTime());
  const blocked = new Set<number>([lunchStart.getTime(), coffeeStart?.getTime() ?? -1]);
  for (let i = 0; i < markers.length - 1; i++) {
    if (blocked.has(markers[i].getTime())) continue;
    if (markers[i + 1].getTime() - markers[i].getTime() >= 60_000) {
      intervals.push([markers[i], markers[i + 1]]);
    }
  }
  void points;

  const task = tasks.find((t) => t.start <= day && t.due >= day && t.status !== 'todo')
    ?? tasks.find((t) => t.status === 'in_progress' || t.status === 'review')
    ?? null;
  const label = task?.key ?? 'Taskio';
  const activity = fillActivity(user.id, sessionId, intervals, rng, label, gis);
  const productive = activity
    .filter((row) => row[8] === 'productive')
    .reduce((sum, row) => sum + Number(row[11]), 0);
  const distracting = activity
    .filter((row) => row[8] === 'unproductive')
    .reduce((sum, row) => sum + Number(row[11]), 0);
  const appTotals = new Map<string, number>();
  for (const row of activity) {
    const name = String(row[4]);
    appTotals.set(name, (appTotals.get(name) ?? 0) + Number(row[11]));
  }
  const topApp = [...appTotals.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Cursor';
  const appTotal = [...appTotals.values()].reduce((a, b) => a + b, 0) || 1;

  let worklog: SqlValue[] | null = null;
  let taskSession: SqlValue[] | null = null;
  const focus = Math.round(effective * 0.82);
  if (task && focus > 600) {
    const started = new Date(checkIn.getTime() + 12 * 60_000);
    const ended = new Date(Math.min(checkOut.getTime() - 8 * 60_000, started.getTime() + focus * 1000));
    const spent = Math.max(60, Math.round((ended.getTime() - started.getTime()) / 1000));
    worklog = [
      randomUUID(),
      task.id,
      user.id,
      spent,
      day,
      WORK_NOTES[Math.floor(rng() * WORK_NOTES.length)],
      'timer',
      ended,
    ];
    taskSession = [
      randomUUID(),
      task.id,
      user.id,
      'ended',
      started,
      ended,
      spent,
      spent,
      WORK_NOTES[Math.floor(rng() * WORK_NOTES.length)],
      started,
      ended,
    ];
  }

  const completedToday = tasks.some((t) => t.status === 'done' && t.due === day) ? 1 : 0;
  const report: SqlValue[] = [
    randomUUID(),
    user.id,
    ORG_ID,
    day,
    'day',
    effective,
    active,
    idle,
    effective,
    Math.round(active * 0.72),
    expected,
    overtimeSecs,
    overtimeSecs,
    productivity.toFixed(2),
    productivity.toFixed(2),
    productivity.toFixed(2),
    (active / Math.max(effective, 1)).toFixed(4),
    (0.72).toFixed(4),
    completedToday,
    (effective / 3600).toFixed(2),
    '8.00',
    topApp,
    ((productive / appTotal) * 100).toFixed(2),
    ((distracting / appTotal) * 100).toFixed(2),
    isLate ? 'late' : 'present',
    isLate,
    leftEarly,
    false,
    false,
    'high',
    checkOut,
  ];

  const jitter = () => (rng() - 0.5) * 0.01;
  const session: SqlValue[] = [
    sessionId,
    user.id,
    ORG_ID,
    'completed',
    checkIn,
    checkOut,
    checkIn,
    checkOut,
    wall,
    active,
    idle,
    effective,
    active,
    idle,
    overtimeSecs,
    0,
    overtimeSecs,
    productivity.toFixed(2),
    day,
    SHIFT_ID,
    'Cairo Office',
    'Africa/Cairo',
    '09:00',
    '17:00',
    expected,
    isLate,
    leftEarly,
    false,
    (30.0286 + jitter()).toFixed(7),
    (31.4913 + jitter()).toFixed(7),
    (30.0286 + jitter()).toFixed(7),
    (31.4913 + jitter()).toFixed(7),
    'validated',
    `41.44.${20 + Math.floor(rng() * 20)}.${10 + Math.floor(rng() * 200)}`,
    '1.8.4',
    checkIn,
  ];

  return { session, breaks, activity, worklog, taskSession, report };
}

function fillActivity(
  userId: string,
  sessionId: string,
  intervals: Array<[Date, Date]>,
  rng: () => number,
  label: string,
  gis: boolean,
): SqlValue[][] {
  const apps: Array<{ name: string; category: string; title: string; url: string | null }> = [
    { name: 'Slack', category: 'productive', title: `#delivery — ${label}`, url: null },
    { name: 'Google Chrome', category: 'productive', title: `${label} · pull requests`, url: 'https://github.com/strategizeit/taskio/pulls' },
    { name: 'Cursor', category: 'productive', title: `${label} — implementation`, url: null },
    { name: 'VS Code', category: 'productive', title: `${label} — review`, url: null },
    { name: gis ? 'Arcgispro' : 'Figma', category: 'productive', title: gis ? `${label} — map layer` : `${label} — handoff`, url: null },
    { name: 'Terminal', category: 'productive', title: 'pnpm test — zsh', url: null },
    { name: 'Notion', category: 'productive', title: `${label} — sprint notes`, url: 'https://www.notion.so/strategizeit/sprint' },
    { name: 'Taskio', category: 'productive', title: 'Taskio · My tasks', url: null },
    { name: 'Microsoft Excel', category: 'neutral', title: 'Sprint capacity.xlsx', url: null },
    { name: 'Mail', category: 'neutral', title: 'Inbox — StrategizeIT', url: null },
  ];
  const rows: SqlValue[][] = [];
  let cursorApp = Math.floor(rng() * apps.length);
  for (const [start, end] of intervals) {
    let cursor = start.getTime();
    const endMs = end.getTime();
    while (cursor < endMs - 90_000) {
      const app = apps[cursorApp % apps.length];
      cursorApp += 1;
      const minutes = 18 + Math.floor(rng() * 28);
      const next = Math.min(endMs, cursor + minutes * 60_000);
      if (next - cursor < 90_000) break;
      const started = new Date(cursor);
      const ended = new Date(next);
      rows.push([
        randomUUID(),
        userId,
        sessionId,
        ORG_ID,
        app.name,
        app.title,
        app.url,
        'active',
        app.category,
        started,
        ended,
        Math.round((next - cursor) / 1000),
        ended,
        started,
      ]);
      cursor = next;
    }
  }
  if (rows.length > 0 && rng() < 0.28) {
    const host = rows[Math.min(rows.length - 1, 3)];
    const started = new Date((host[9] as Date).getTime());
    const ended = new Date(started.getTime() + (4 + Math.floor(rng() * 4)) * 60_000);
    if (ended <= (host[10] as Date)) {
      rows.push([
        randomUUID(),
        userId,
        sessionId,
        ORG_ID,
        'YouTube',
        'Release walkthrough',
        null,
        'active',
        'unproductive',
        started,
        ended,
        Math.round((ended.getTime() - started.getTime()) / 1000),
        ended,
        started,
      ]);
    }
  }
  return rows;
}

async function backfillExistingSessions(
  timeDb: Client,
  agentDb: Client,
  users: UserRow[],
  tasksByUser: Map<string, TaskRef[]>,
) {
  const withActivity = await agentDb.query<{ work_session_id: string }>(
    `SELECT DISTINCT work_session_id
     FROM activity_logs
     WHERE organization_id = $1 AND work_session_id IS NOT NULL`,
    [ORG_ID],
  );
  const covered = new Set(withActivity.rows.map((r) => r.work_session_id));
  const sessions = await timeDb.query<{
    id: string;
    user_id: string;
    date: string;
    checked_in_at: Date;
    checked_out_at: Date;
    breaks: string;
  }>(
    `SELECT s.id, s.user_id, s.date::text AS date, s.checked_in_at, s.checked_out_at,
            (SELECT count(*) FROM work_session_breaks b WHERE b.work_session_id = s.id)::text AS breaks
     FROM work_sessions s
     WHERE s.organization_id = $1 AND s.status = 'completed' AND s.checked_out_at IS NOT NULL`,
    [ORG_ID],
  );
  const userById = new Map(users.map((u) => [u.id, u]));
  const activityRows: SqlValue[][] = [];
  const breakRows: SqlValue[][] = [];
  let touched = 0;
  for (const session of sessions.rows) {
    const user = userById.get(session.user_id);
    if (!user) continue;
    const rng = mulberry32(hashSeed(`${session.id}:backfill`));
    const start = new Date(session.checked_in_at);
    const end = new Date(session.checked_out_at);
    if (end.getTime() - start.getTime() < 20 * 60_000) continue;
    const needsBreaks = Number(session.breaks) === 0;
    const intervals: Array<[Date, Date]> = [[start, end]];
    if (needsBreaks) {
      const startMin = cairoMinutes(start);
      const endMin = cairoMinutes(end);
      const day = session.date;
      if (startMin < 13 * 60 && endMin > 14 * 60) {
        const lunchStart = atCairo(day, 13 * 60);
        const lunchEnd = atCairo(day, 13 * 60 + 45);
        if (lunchStart > start && lunchEnd < end) {
          breakRows.push([
            randomUUID(),
            session.id,
            'lunch',
            lunchStart,
            lunchEnd,
            45 * 60,
            lunchStart,
          ]);
          intervals.length = 0;
          intervals.push([start, lunchStart], [lunchEnd, end]);
        }
      }
    }
    if (!covered.has(session.id)) {
      const gis = (user.department ?? '').toLowerCase().includes('gis');
      const task = (tasksByUser.get(user.id) ?? []).find((t) => t.start <= session.date && t.due >= session.date);
      activityRows.push(
        ...fillActivity(user.id, session.id, intervals, rng, task?.key ?? 'Taskio', gis),
      );
      touched += 1;
    } else if (needsBreaks && breakRows.length) {
      touched += 1;
    }
  }
  await insertRows(
    timeDb,
    'work_session_breaks',
    ['id', 'work_session_id', 'break_type', 'started_at', 'ended_at', 'duration_secs', 'created_at'],
    breakRows,
  );
  await insertRows(
    agentDb,
    'activity_logs',
    [
      'id', 'user_id', 'work_session_id', 'organization_id', 'app_name', 'window_title',
      'active_tab_url', 'activity_type', 'app_category', 'started_at', 'ended_at',
      'duration_secs', 'recorded_at', 'created_at',
    ],
    activityRows,
    'ON CONFLICT (user_id, app_name, started_at) DO NOTHING',
    200,
  );
  return touched;
}

async function refreshAppSummaries(agentDb: Client, reportsDb: Client) {
  const grouped = await agentDb.query<{
    user_id: string;
    report_date: string;
    app_name: string;
    app_category: string;
    total_secs: number;
  }>(
    `SELECT user_id,
            (started_at AT TIME ZONE 'Africa/Cairo')::date::text AS report_date,
            app_name,
            max(app_category) AS app_category,
            COALESCE(SUM(duration_secs), 0)::int AS total_secs
     FROM activity_logs
     WHERE organization_id = $1
       AND started_at >= '2026-01-01'
       AND started_at < '2026-12-13'
     GROUP BY user_id, 2, app_name`,
    [ORG_ID],
  );
  const dayTotal = new Map<string, number>();
  for (const row of grouped.rows) {
    const key = `${row.user_id}|${row.report_date}`;
    dayTotal.set(key, (dayTotal.get(key) ?? 0) + Number(row.total_secs));
  }
  const now = new Date();
  const rows: SqlValue[][] = grouped.rows.map((row) => {
    const total = dayTotal.get(`${row.user_id}|${row.report_date}`) || 1;
    return [
      randomUUID(),
      row.user_id,
      row.report_date,
      row.app_name,
      row.app_category,
      Number(row.total_secs),
      ((Number(row.total_secs) / total) * 100).toFixed(2),
      now,
    ];
  });
  await insertRows(
    reportsDb,
    'app_usage_summaries',
    ['id', 'user_id', 'report_date', 'app_name', 'app_category', 'total_secs', 'pct_of_day', 'generated_at'],
    rows,
    'ON CONFLICT (user_id, report_date, app_name) DO NOTHING',
    400,
  );
  return rows.length;
}

async function refreshIssueTime(tasksDb: Client) {
  await tasksDb.query(
    `UPDATE issues i
     SET time_logged = sub.secs,
         original_est = CASE
           WHEN i.status = 'done' THEN GREATEST(ROUND(sub.secs * 0.96)::int, 3600)
           WHEN i.status IN ('in_progress', 'review') THEN GREATEST(sub.secs + 10 * 3600, 16 * 3600)
           ELSE i.original_est
         END,
         remaining_est = CASE
           WHEN i.status = 'done' THEN 0
           WHEN i.status IN ('in_progress', 'review') THEN 10 * 3600
           ELSE i.remaining_est
         END,
         updated_at = now()
     FROM (
       SELECT issue_id, SUM(time_spent)::int AS secs
       FROM worklogs
       GROUP BY issue_id
     ) sub
     WHERE i.id = sub.issue_id
       AND i.organization_id = $1
       AND i.key ~ '^(SZOPS|SZGIS|SZBIL|SZMOB|SZPRT|SZQA)-'`,
    [ORG_ID],
  );
}

async function fillMissingReports(timeDb: Client, reportsDb: Client) {
  const sessions = await timeDb.query<{
    user_id: string;
    date: string;
    total_secs: number | null;
    active_secs: number | null;
    idle_secs: number | null;
    effective_work_secs: number | null;
    productivity_pct: string | null;
    overtime_seconds: number | null;
    net_overtime_seconds: number | null;
    is_late: boolean;
    left_early: boolean;
    checked_out_at: Date | null;
  }>(
    `SELECT DISTINCT ON (user_id, date)
            user_id, date::text AS date, total_secs, active_secs, idle_secs, effective_work_secs,
            productivity_pct, overtime_seconds, net_overtime_seconds, is_late, left_early, checked_out_at
     FROM work_sessions
     WHERE organization_id = $1 AND date BETWEEN $2 AND $3
     ORDER BY user_id, date, checked_out_at DESC NULLS LAST`,
    [ORG_ID, YEAR_START, YEAR_END],
  );
  const have = new Set(
    (
      await reportsDb.query<{ user_id: string; report_date: string }>(
        `SELECT user_id, report_date::text
         FROM productivity_reports
         WHERE organization_id = $1 AND report_date BETWEEN $2 AND $3`,
        [ORG_ID, YEAR_START, YEAR_END],
      )
    ).rows.map((row) => `${row.user_id}|${row.report_date}`),
  );
  const rows: SqlValue[][] = [];
  for (const session of sessions.rows) {
    if (have.has(`${session.user_id}|${session.date}`)) continue;
    const effective = Number(session.effective_work_secs ?? session.total_secs ?? 0);
    const active = Number(session.active_secs ?? Math.round(effective * 0.85));
    const idle = Number(session.idle_secs ?? Math.max(0, effective - active));
    const pct = session.productivity_pct ?? '85.00';
    rows.push([
      randomUUID(),
      session.user_id,
      ORG_ID,
      session.date,
      'day',
      effective,
      active,
      idle,
      effective,
      Math.round(active * 0.72),
      Number(session.overtime_seconds ?? 0) > 0 ? 8 * 3600 : 8 * 3600,
      Number(session.overtime_seconds ?? 0),
      Number(session.net_overtime_seconds ?? session.overtime_seconds ?? 0),
      pct,
      pct,
      pct,
      (active / Math.max(effective, 1)).toFixed(4),
      '0.7200',
      0,
      (effective / 3600).toFixed(2),
      '8.00',
      'Cursor',
      '82.00',
      '4.00',
      session.is_late ? 'late' : 'present',
      session.is_late,
      session.left_early,
      false,
      false,
      'high',
      session.checked_out_at ?? atCairo(session.date, 17 * 60),
    ]);
  }
  await insertRows(
    reportsDb,
    'productivity_reports',
    [
      'id', 'user_id', 'organization_id', 'report_date', 'period',
      'total_work_secs', 'active_secs', 'idle_secs', 'effective_work_secs', 'focus_secs',
      'expected_shift_secs', 'overtime_secs', 'net_overtime_secs',
      'productivity_pct', 'raw_productivity_score', 'policy_adjusted_productivity_score',
      'active_ratio', 'focus_ratio', 'tasks_completed', 'actual_hours', 'estimated_hours',
      'top_app', 'productive_app_pct', 'distracting_app_pct',
      'attendance_status', 'is_late', 'left_early', 'is_holiday', 'is_on_leave',
      'score_confidence', 'generated_at',
    ],
    rows,
    'ON CONFLICT (user_id, report_date) DO NOTHING',
  );
  return rows.length;
}

async function seedTimesheets(tasksDb: Client, timeDb: Client, adminId: string) {
  const logs = await tasksDb.query<{
    user_id: string;
    logged_date: string;
    issue_id: string;
    project_id: string;
    time_spent: number;
    comment: string | null;
  }>(
    `SELECT w.user_id, w.logged_date::text, w.issue_id, i.project_id, w.time_spent, w.comment
     FROM worklogs w
     JOIN issues i ON i.id = w.issue_id
     WHERE i.organization_id = $1
       AND i.key ~ '^(SZOPS|SZGIS|SZBIL|SZMOB|SZPRT|SZQA)-'
       AND w.logged_date >= '2026-01-01'`,
    [ORG_ID],
  );
  const existingPeriods = await timeDb.query<{ id: string; user_id: string; period_start: string }>(
    `SELECT id, user_id, period_start::text FROM timesheet_periods WHERE organization_id = $1`,
    [ORG_ID],
  );
  const periodIdByKey = new Map(
    existingPeriods.rows.map((row) => [`${row.user_id}|${row.period_start}`, row.id]),
  );
  const existingEntries = await timeDb.query<{ user_id: string; work_date: string }>(
    `SELECT p.user_id, e.work_date::text
     FROM timesheet_entries e
     JOIN timesheet_periods p ON p.id = e.period_id
     WHERE e.organization_id = $1`,
    [ORG_ID],
  );
  const haveEntry = new Set(existingEntries.rows.map((row) => `${row.user_id}|${row.work_date}`));
  type Bucket = {
    userId: string;
    start: string;
    end: string;
    entries: typeof logs.rows;
  };
  const buckets = new Map<string, Bucket>();
  const entryRows: SqlValue[][] = [];
  for (const log of logs.rows) {
    if (haveEntry.has(`${log.user_id}|${log.logged_date}`)) continue;
    const bounds = weekBounds(log.logged_date);
    const key = `${log.user_id}|${bounds.start}`;
    const periodId = periodIdByKey.get(key);
    if (periodId) {
      entryRows.push([
        randomUUID(),
        periodId,
        ORG_ID,
        log.issue_id,
        log.project_id,
        log.logged_date,
        Number(log.time_spent),
        'timer',
        log.comment,
        true,
      ]);
      haveEntry.add(`${log.user_id}|${log.logged_date}`);
      continue;
    }
    const bucket = buckets.get(key) ?? {
      userId: log.user_id,
      start: bounds.start,
      end: bounds.end,
      entries: [],
    };
    bucket.entries.push(log);
    buckets.set(key, bucket);
  }
  const periodRows: SqlValue[][] = [];
  for (const bucket of buckets.values()) {
    const id = randomUUID();
    const total = bucket.entries.reduce((sum, row) => sum + Number(row.time_spent), 0);
    const current = bucket.end >= TODAY;
    periodRows.push([
      id,
      ORG_ID,
      bucket.userId,
      bucket.start,
      bucket.end,
      current ? 'draft' : 'approved',
      total,
      total,
      0,
      current ? null : atCairo(addDays(bucket.end, 1), 10 * 60),
      current ? null : adminId,
      current ? null : atCairo(addDays(bucket.end, 1), 15 * 60),
      current ? null : 'Approved. Hours match the week’s check-ins.',
    ]);
    for (const entry of bucket.entries) {
      entryRows.push([
        randomUUID(),
        id,
        ORG_ID,
        entry.issue_id,
        entry.project_id,
        entry.logged_date,
        Number(entry.time_spent),
        'timer',
        entry.comment,
        true,
      ]);
    }
  }
  await insertRows(
    timeDb,
    'timesheet_periods',
    [
      'id', 'organization_id', 'user_id', 'period_start', 'period_end', 'status',
      'total_seconds', 'billable_seconds', 'overtime_seconds',
      'submitted_at', 'reviewed_by', 'reviewed_at', 'manager_note',
    ],
    periodRows,
    'ON CONFLICT (organization_id, user_id, period_start) DO NOTHING',
  );
  await insertRows(
    timeDb,
    'timesheet_entries',
    [
      'id', 'period_id', 'organization_id', 'issue_id', 'project_id', 'work_date',
      'seconds', 'source', 'note', 'billable',
    ],
    entryRows,
  );
  await timeDb.query(
    `UPDATE timesheet_periods p
     SET total_seconds = sub.secs,
         billable_seconds = sub.secs,
         updated_at = now()
     FROM (
       SELECT period_id, COALESCE(SUM(seconds), 0)::int AS secs
       FROM timesheet_entries
       WHERE organization_id = $1
       GROUP BY period_id
     ) sub
     WHERE p.id = sub.period_id AND p.organization_id = $1`,
    [ORG_ID],
  );
  return periodRows.length + entryRows.length;
}

async function seedDailyExtras(
  timeDb: Client,
  reportsDb: Client,
  screenshotsDb: Client,
  notifDb: Client,
  users: UserRow[],
) {
  const sessions = await timeDb.query<{ id: string; user_id: string; date: string; checked_in_at: Date }>(
    `SELECT id, user_id, date::text AS date, checked_in_at
     FROM work_sessions
     WHERE organization_id = $1 AND date BETWEEN $2 AND $3`,
    [ORG_ID, YEAR_START, YEAR_END],
  );
  const names = new Map(users.map((u) => [u.id, `${u.first_name} ${u.last_name}`.trim()]));
  const shotHave = new Set(
    (
      await screenshotsDb.query<{ work_session_id: string }>(
        `SELECT DISTINCT work_session_id FROM screenshots WHERE organization_id = $1 AND work_session_id IS NOT NULL`,
        [ORG_ID],
      )
    ).rows.map((r) => r.work_session_id),
  );
  const noteHave = new Set(
    (
      await notifDb.query<{ user_id: string; day: string }>(
        `SELECT user_id, (created_at AT TIME ZONE 'Africa/Cairo')::date::text AS day
         FROM notifications
         WHERE organization_id = $1 AND type = 'daily_summary'`,
        [ORG_ID],
      )
    ).rows.map((r) => `${r.user_id}|${r.day}`),
  );
  const standupHave = new Set(
    (
      await reportsDb.query<{ target_user_id: string; summary_date: string }>(
        `SELECT target_user_id, summary_date::text
         FROM standup_summaries
         WHERE organization_id = $1`,
        [ORG_ID],
      )
    ).rows.map((r) => `${r.target_user_id}|${r.summary_date}`),
  );

  const shots: SqlValue[][] = [];
  const notes: SqlValue[][] = [];
  const standups: SqlValue[][] = [];
  for (const session of sessions.rows) {
    const name = names.get(session.user_id) ?? 'Team member';
    if (!shotHave.has(session.id)) {
      for (const minutes of [10 * 60 + 30, 15 * 60 + 10]) {
        const captured = atCairo(session.date, minutes);
        const id = randomUUID();
        shots.push([
          id,
          session.user_id,
          session.id,
          ORG_ID,
          'uploaded',
          `screenshots/${ORG_ID}/${session.user_id}/${id}.jpg`,
          180000,
          `screenshots/${ORG_ID}/${session.user_id}/${id}-thumb.jpg`,
          captured,
          'Cursor — delivery work',
          captured,
          365,
          atCairo(addDays(session.date, 365), 18 * 60),
        ]);
      }
      shotHave.add(session.id);
    }
    const key = `${session.user_id}|${session.date}`;
    if (!noteHave.has(key)) {
      const at = atCairo(session.date, 18 * 60);
      notes.push([
        randomUUID(),
        session.user_id,
        ORG_ID,
        'daily_summary',
        session.date < TODAY ? 'read' : 'unread',
        'Daily summary is ready',
        `${name} has a full workday on ${session.date}, with check-in, breaks, and app activity.`,
        'work_session',
        session.id,
        JSON.stringify({ day: session.date }),
        at,
        session.date < TODAY ? at : null,
      ]);
      noteHave.add(key);
    }
    if (!standupHave.has(key)) {
      standups.push([
        randomUUID(),
        ORG_ID,
        session.user_id,
        session.user_id,
        session.date,
        `Standup for ${session.date}: ${name} checked in, took lunch and a short break, and stayed on delivery work in Cursor, Chrome, and Slack.`,
        'rule_based',
        JSON.stringify({ day: session.date }),
        atCairo(session.date, 18 * 60),
      ]);
      standupHave.add(key);
    }
  }
  await insertRows(
    screenshotsDb,
    'screenshots',
    [
      'id', 'user_id', 'work_session_id', 'organization_id', 'status', 'storage_path',
      'file_size', 'thumbnail_path', 'captured_at', 'window_title', 'uploaded_at',
      'retention_days', 'expires_at',
    ],
    shots,
    '',
    400,
  );
  await insertRows(
    notifDb,
    'notifications',
    [
      'id', 'user_id', 'organization_id', 'type', 'status', 'title', 'body',
      'reference_type', 'reference_id', 'data', 'created_at', 'read_at',
    ],
    notes,
    '',
    400,
  );
  await insertRows(
    reportsDb,
    'standup_summaries',
    [
      'id', 'organization_id', 'user_id', 'target_user_id', 'summary_date',
      'summary_text', 'source', 'context', 'created_at',
    ],
    standups,
    '',
    400,
  );
  return { screenshots: shots.length, notifications: notes.length, standups: standups.length };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

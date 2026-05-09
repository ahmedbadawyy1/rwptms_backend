# QA Test Plan — Reports & Productivity System

> Audience: QA / Test engineers
> Backend version: includes `ShiftWorkdays1741000000000` migration and Org Default Shift release.
> Last updated: this release.

This document is the single source of truth for testing the **end-to-end reports and productivity system** in RWPTMS. It explains how the system works, then gives a complete suite of test scenarios with concrete preconditions, steps, and expected outcomes.

---

## Table of Contents

1. System Overview & Architecture
2. Data Pipeline (how a report is built)
3. Cron Jobs & Schedules
4. Roles & Permissions
5. The Fairness Model (critical to understand before testing)
6. Endpoint Catalog
7. Test Environment Setup
8. Test Suite — Functional
9. Test Suite — Fairness & Edge Cases
10. Test Suite — Performance / Reliability
11. Test Suite — Security & RBAC
12. Test Data Templates
13. Bug Reporting Template
14. Glossary

---

## 1) System Overview & Architecture

The reports system is a multi‑service pipeline. Several sources are aggregated by `report-svc` into one daily row per user (`productivity_reports`), which then powers every report screen, export, and email.

```
┌────────────────┐    ┌────────────────┐    ┌────────────────┐    ┌────────────────┐
│  Desktop Agent │───▶│   agent-svc    │───▶│   report-svc   │◀───│   task-svc     │
│  (activity,    │    │  (app classify,│    │  (KPIs,        │    │  (assigned,    │
│   focus, idle) │    │   focus calc)  │    │   alerts,      │    │   completed,   │
└────────────────┘    └────────────────┘    │   exports,     │    │   overdue)     │
                                            │   emails)      │    └────────────────┘
                                            └────────▲───────┘
                                                     │
┌────────────────┐    ┌────────────────┐             │
│ Mobile/Web app │───▶│   time-svc     │─────────────┘
│  (check-in,    │    │  (sessions,    │     compliance summary
│   check-out)   │    │   shifts,      │     (expectedShiftSecs,
│                │    │   leaves,      │      isLate, attendanceStatus,
│                │    │   holidays,    │      effectiveWorkSecs)
│                │    │   workdays)    │
└────────────────┘    └────────────────┘
```

Daily flow (one user, one day):

1. Agent collects activity → `agent-svc` classifies app categories.
2. User checks in/out → `time-svc` writes `WorkSession` rows.
3. At 23:50 UTC every night, `report-svc.cron` resolves each org's users:
   - calls `time-svc.getComplianceSummary` → shift, expected hours, late flag, work seconds, off-day status.
   - calls `agent-svc.getAppUsage` → top apps + productive/distracting share.
   - calls `task-svc.getStatsForUser` → tasks started/completed/overdue.
4. Combined into a single `ProductivityReport` row.
5. `KpiEvaluatorService` triggers `KpiAlert` rows when thresholds are crossed (skipping exempt/low-confidence days).
6. A per-user `report.daily_summary_ready` event triggers the employee email.
7. After all users for the org are done, an `org_daily_digest_ready` event triggers the manager/admin PDF digest.
8. `productivity-export-data.service` is the canonical builder for any range export (PDF/CSV/JSON), used both by manual exports and the manager digest.

---

## 2) Data Pipeline — How a report is built

A daily row contains:

| Field | Source | Notes |
|---|---|---|
| `attendanceStatus` | time-svc compliance summary | `present` / `late` / `absent` / `leave` / `holiday` / `off_day` |
| `expectedShiftSecs` | time-svc, derived from shift + workdays + leave fraction | `0` if non-workday or fully on leave or no shift |
| `isLate` | time-svc | true when first check‑in > shift start + grace, AND `expectedShiftSecs > 0` |
| `totalWorkSecs` / `activeSecs` / `idleSecs` | time-svc + agent-svc | summed across all sessions of the day |
| `productivityPct` | derived | `active / (active + idle) * 100` |
| `policyAdjustedProductivityScore` | report-svc weighted KPI | composite score with fairness rules |
| `scoreConfidence` | derived | `low` / `medium` / `high` / `n/a` |
| `tasksCompleted/Started/Overdue` | task-svc | for tasks **assigned-to** the user, in [start..end] range |
| `topApp` / `productiveAppPct` / `distractingAppPct` | agent-svc app usage | rolled up |

A range report (e.g. last 7 days) is the average / sum across daily rows, with **n/a** rows excluded from averages — that's the fairness gate.

---

## 3) Cron Jobs & Schedules

All times are UTC.

| Cron | Time | Purpose | Idempotent? |
|---|---|---|---|
| `EVERY_DAY_AT_MIDNIGHT` | `00:00` | CFD snapshots for project boards | yes |
| `0 1 * * *` | `01:00` | Detect overdue tasks (sets `tasksOverdue` flag) | yes |
| `0 3 * * *` | `03:00` | Cleanup expired report exports (S3) | yes |
| `50 23 * * *` | `23:50` | **Generate daily reports for all orgs/users** + emit per‑user `daily_summary_ready` + per‑org `org_daily_digest_ready` | yes — in-memory dedupe per `org:date` |

> Manager digest emails are gated by env var `DAILY_DIGEST_EMAILS_ENABLED`. Set to `1` / `true` to enable in any environment.

---

## 4) Roles & Permissions

| Role | What they can read | What they can mutate |
|---|---|---|
| `EMPLOYEE` | Own reports, own compliance, own task summary, own daily email | Trigger `me/generate-daily` for themselves |
| `MANAGER` | Their team(s)' reports, comparison, drilldown, alerts, targets, exports | Create/update productivity targets |
| `ORG_ADMIN` | Whole org reports, thresholds, exports | All of MANAGER + thresholds CRUD + override scopes |
| `SUPER_ADMIN` | Everything across orgs (impersonation) | Same as ORG_ADMIN |

Most cross-user reads must enforce `assertExportScope` — managers can't access users outside their teams. Verify this in the security suite.

---

## 5) The Fairness Model — Read this before testing

This is the easiest place to file false-positive bugs. The system **deliberately** treats certain days specially:

### What is an *exempt* day?

A day where productivity must NOT count:

- Approved full leave (`leave.dailyFraction >= 1`)
- Public holiday with `isWorkingDay = false`
- A weekday that is **not** in the user's shift's `workdays` array

For exempt days:

- `attendanceStatus` is `leave` / `holiday` / `off_day`
- `expectedShiftSecs = 0`
- `isLate` is forced to `false`
- `attendance_compliance_pct = 100` (treated as compliant, not penalized)
- `scoreConfidence = 'n/a'`
- KPI alerts for productivity / focus are **suppressed**

### What is a *low confidence* day?

- Productivity threshold alerts are **also** suppressed for `scoreConfidence === 'low'`.
- Range averages **exclude** `'n/a'` and may downweight `'low'` rows depending on the export.

### Lateness — the cascade

Lateness is decided against a single resolved shift, picked in this order:

1. Personal shift (`ShiftAssignment.userId = thisUser`)
2. Team shift (any active assignment whose `teamId` matches one of the user's teams)
3. Org default (assignment with both `userId` and `teamId` `null`)

A user with **no** shift and **no** org default cannot be late or absent.

> If a manager flags a "false absent" or "wrong late" — first check the user's resolved shift via `GET /v1/time/compliance-summary?userId=…&date=…`. The bug almost always turns out to be data, not code.

---

## 6) Endpoint Catalog

All endpoints are versioned under `/v1`. Replace `BASE` with the gateway URL.

### 6.1 Employee endpoints (any authenticated user)

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/reports/me?startDate=&endDate=` | Daily KPI rows + range aggregates + task summary |
| GET | `/v1/reports/compliance/me?startDate=&endDate=` | Attendance summary only |
| GET | `/v1/reports/explain-score?date=` | Why was today's score X? Returns components or `hasData=false` |
| POST | `/v1/reports/me/generate-daily` `{ date }` | On-demand recompute for one day (rate-limited) |
| GET | `/v1/reports/tasks/performance?startDate=&endDate=` | Per-task hours / variance / completion |
| GET | `/v1/reports/analytics/advanced?startDate=&endDate=` | Burnout risk, consistency, trends |

### 6.2 Manager endpoints (`MANAGER`, `ORG_ADMIN`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/reports/user/:userId?startDate=&endDate=` | Anyone-in-scope report |
| GET | `/v1/reports/team/:teamId?startDate=&endDate=` | Team aggregate |
| GET | `/v1/reports/compliance/team/:teamId?startDate=&endDate=` | Team attendance |
| GET | `/v1/reports/productivity/team/all` | All teams' productivity for org |
| GET | `/v1/reports/team-benchmark` | Team comparison vs org average |
| GET | `/v1/reports/manager-dashboard` | Manager summary tiles |
| GET | `/v1/reports/comparison?userIds=&startDate=&endDate=` | Side-by-side users |
| GET | `/v1/reports/timeline/:userId?date=` | Hourly timeline |
| GET | `/v1/reports/apps/:userId?startDate=&endDate=` | Per-user app usage |
| GET | `/v1/reports/drilldown?...` | Filter by metric / threshold |
| GET | `/v1/reports/alerts?...` | KPI alerts list |
| GET | `/v1/reports/targets` / POST `/v1/reports/targets` | Productivity targets CRUD |

### 6.3 Org Admin endpoints (`ORG_ADMIN` only)

| Method | Path | Purpose |
|---|---|---|
| GET | `/v1/reports/org?startDate=&endDate=` | Org-wide productivity |
| GET | `/v1/reports/compliance/org?startDate=&endDate=` | Org-wide attendance |
| GET | `/v1/reports/productivity/org` | Org productivity tiles |
| GET / POST / PATCH / DELETE | `/v1/reports/thresholds[/:id]` | KPI thresholds CRUD |

### 6.4 Exports (employee or in-scope manager/admin)

| Method | Path | Purpose |
|---|---|---|
| POST | `/v1/reports/export?format=pdf\|csv\|json&scope=...` | Queue export |
| GET | `/v1/reports/export-data?...&format=...` | Synchronous export (small ranges) |
| GET | `/v1/reports/export/:exportId` | Status |
| GET | `/v1/reports/export/:exportId/download?disposition=inline\|attachment` | Pre-signed S3 URL |

### 6.5 Time / Shifts / Default Shift

| Method | Path | Purpose |
|---|---|---|
| GET / POST / PATCH / DELETE | `/v1/time/shifts[/:id]` | Shift CRUD (now includes `workdays`) |
| GET / POST / DELETE | `/v1/time/shift-assignments[/:id]` | Assignment CRUD (response now has `scope`) |
| GET / PUT / DELETE | `/v1/time/shifts/default` | **NEW** — Org default shift |
| GET | `/v1/time/compliance-summary?userId=&date=&timezone=` | Daily compliance for a user |

---

## 7) Test Environment Setup

### Required services
All `docker-compose.prod.yml` services running, plus:

- NATS (event bus)
- Redis (cache + idempotency)
- 11 Postgres DBs
- MinIO/S3 (export storage)

### Test users (seed via admin UI or `seed-org-demo-data.sql`)

| Login | Role | Notes |
|---|---|---|
| `super_admin@test` | SUPER_ADMIN | impersonation |
| `admin@test` | ORG_ADMIN | full org read |
| `manager_a@test` | MANAGER | manages Team A |
| `manager_b@test` | MANAGER | manages Team B |
| `alice@test` | EMPLOYEE | Team A, has personal shift |
| `bob@test` | EMPLOYEE | Team A, no personal shift (uses team) |
| `carol@test` | EMPLOYEE | not in any team (uses org default) |
| `dan@test` | EMPLOYEE | not in any team, no org default (no schedule) |

### Required setup before test runs

1. Org default shift: leave **unset** initially; set during specific tests.
2. Team A shift: `Team A 09:00–17:00, grace 10, workdays Mon–Fri`.
3. Alice's personal shift: `Personal 08:00–16:00, grace 5, workdays Mon–Fri`.
4. Public holiday seeded for `today + 3 days`.
5. Bob has approved leave for `today + 1 day` (full day).
6. Time zone: org default `Africa/Cairo` unless test specifies otherwise.

### Helpful URLs

- Swagger: `BASE/api`
- Postman collection: `docs/postman/rwptms-backend.postman_collection.json`
- Daily cron manual trigger: NATS event `report.generate_daily` (use NATS CLI)

---

## 8) Test Suite — Functional

### 8.1 Daily Report Generation

#### TC-RPT-001: Report exists after nightly cron
**Pre:** Alice has `WorkSession` rows yesterday with active=4h, idle=1h.
**Steps:** Wait for 23:50 UTC cron OR trigger manually via `POST /v1/reports/me/generate-daily { "date": "<yesterday>" }`.
**Expected:**
- `GET /v1/reports/me?startDate=<yesterday>&endDate=<yesterday>` returns 1 row.
- `attendanceStatus = 'present'` (Alice is on Mon–Fri shift, yesterday was a weekday).
- `productivityPct ≈ 80%` (4 / (4+1) * 100).
- `tasksCompleted` reflects task-svc data.
- `scoreConfidence` is `'medium'` or `'high'`.

#### TC-RPT-002: Report request for missing day
**Steps:** `GET /v1/reports/explain-score?date=2030-01-01` (future, no data).
**Expected:** `200 OK`, body `{ data: { hasData: false, score: null, reason: 'no_report_for_date' } }`. **Not** 500/RPC error.

#### TC-RPT-003: Range averages skip exempt rows
**Pre:** Alice has 5 days: 4 present, 1 holiday.
**Steps:** `GET /v1/reports/me?startDate=Mon&endDate=Fri`.
**Expected:** Range KPIs show `expectedWorkdays = 4` and the exempt day is NOT included in the productivity average.

### 8.2 Lateness & the Cascade

#### TC-RPT-010: Personal shift wins over team shift
**Pre:** Alice has personal shift `08:00, grace 5`. Team A shift `09:00, grace 10`. Alice checks in at `08:10`.
**Expected:** `isLate = true` (vs personal). Compliance summary's `shift.id` matches her personal shift.

#### TC-RPT-011: Team shift used when no personal shift
**Pre:** Bob has no personal shift, his team's shift is `09:00, grace 10`. Bob checks in `09:08`.
**Expected:** `isLate = false` (within grace). `shift.id` matches team's shift.

#### TC-RPT-012: Org default applies when neither personal nor team shift
**Pre:** Carol is in no team, and the org has a default `09:00, grace 10`. Carol checks in `09:30`.
**Expected:** `isLate = true`. `shift.id` matches the org default.

#### TC-RPT-013: No shift at all → never late
**Pre:** Dan is in no team, no personal shift, no org default exists. Dan checks in `13:00`.
**Expected:** `isLate = false`. `attendanceStatus = 'present'`. `expectedShiftSecs = 0`. No KPI alerts fire.

#### TC-RPT-014: Lateness on a non-workday is suppressed
**Pre:** Alice's shift workdays = `[1,2,3,4,5]`. Today is **Saturday**. Alice checks in `10:00`.
**Expected:** `isLate = false`. `attendanceStatus = 'present'`. `expectedShiftSecs = 0`. No late alerts.

#### TC-RPT-015: Saturday with no check-in for Mon-Fri user
**Expected:** `attendanceStatus = 'off_day'`, NOT `'absent'`. No alert.

#### TC-RPT-016: Weekday with no check-in for shifted user
**Expected:** `attendanceStatus = 'absent'` if `expectedShiftSecs > 0`. Alert may fire if a `late_checkin_count`/absence threshold is configured.

### 8.3 Org Default Shift Management (new)

#### TC-RPT-020: Empty state
**Steps:** Fresh org, `GET /v1/time/shifts/default`.
**Expected:** `200 OK`, `data: { hasDefault: false, assignment: null, shift: null }`.

#### TC-RPT-021: Set default
**Steps:** Create a shift, then `PUT /v1/time/shifts/default { shiftId }`.
**Expected:**
- 200 with `hasDefault: true`.
- A new row appears in `GET /v1/time/shift-assignments` with `scope: 'org_default'`, both `userId` and `teamId` null.
- An audit log row with `action='set_default_shift'` exists.

#### TC-RPT-022: Replace default (idempotent / atomic)
**Steps:** Set default to shift A, then `PUT` again with shift B's id.
**Expected:**
- `GET /v1/time/shifts/default.shift.id === B.id`.
- In `GET /v1/time/shift-assignments` only **one** active row has `scope=org_default`. The previous default row has `isActive=false`.
- A second audit log entry `set_default_shift` with `oldValues.shiftId = A`, `newValues.shiftId = B`.

#### TC-RPT-023: Clear default
**Steps:** `DELETE /v1/time/shifts/default`.
**Expected:** `data: { success: true, cleared: 1 }`. Subsequent `GET` returns `hasDefault: false`. Audit `clear_default_shift` row created.

#### TC-RPT-024: 404 on inactive shift
**Steps:** Soft-delete a shift, then `PUT /v1/time/shifts/default { shiftId: <that id> }`.
**Expected:** `404 NOT_FOUND`.

#### TC-RPT-025: 400 on missing shiftId
**Steps:** `PUT /v1/time/shifts/default {}`.
**Expected:** `400 VALIDATION_FAILED`.

#### TC-RPT-026: Delete shift cascades default removal
**Pre:** Default points to shift X.
**Steps:** `DELETE /v1/time/shifts/<X>`.
**Expected:** `deactivatedAssignments >= 1`. `GET /v1/time/shifts/default` → `hasDefault: false`.

### 8.4 Workdays

#### TC-RPT-030: Default workdays on shift create
**Steps:** Create a shift without `workdays` field.
**Expected:** Persisted `workdays = [1,2,3,4,5]`.

#### TC-RPT-031: Sun–Thu workweek
**Steps:** Create shift with `workdays=[0,1,2,3,4]`. Assign to a user. Check on Friday.
**Expected:** `attendanceStatus = 'off_day'` even with no leave/holiday. Saturday and Sunday behavior also correct.

#### TC-RPT-032: Validation rejects out-of-range
**Steps:** Create shift with `workdays=[7]` or `[-1]` or `[1,1,2]`.
**Expected:** Either rejected (400) or normalized server-side to a valid set; client must see consistent result. Document chooses rejection (`400 VALIDATION_FAILED`).

#### TC-RPT-033: 7-day workweek
**Steps:** `workdays=[0,1,2,3,4,5,6]`. Check on every weekday + Saturday + Sunday.
**Expected:** Every day non-exempt, late detection always active.

### 8.5 Compliance Edge Cases

#### TC-RPT-040: Approved full-day leave
**Pre:** Alice has approved leave today (`dailyFraction = 1`). She does NOT check in.
**Expected:** `attendanceStatus = 'leave'`. `productivity_pct` not penalized. KPI alerts skipped.

#### TC-RPT-041: Half-day leave
**Pre:** Alice has approved leave with `dailyFraction = 0.5`. She works 4h.
**Expected:** `expectedShiftSecs` is reduced by 50%. Lateness still possible against the original shift start.

#### TC-RPT-042: Public holiday
**Pre:** Holiday is `isWorkingDay=false`, no sessions.
**Expected:** `attendanceStatus = 'holiday'`. `expectedShiftSecs=0`.

#### TC-RPT-043: Working holiday
**Pre:** Holiday with `isWorkingDay=true`. Alice works.
**Expected:** Treated like a normal workday.

#### TC-RPT-044: Two sessions same day
**Pre:** Alice checks in 09:00, out 12:00, in 13:00, out 17:00.
**Expected:** `totalWorkSecs ≈ 7h`. Lateness uses earliest check-in.

#### TC-RPT-045: Overnight shift (22:00 → 06:00)
**Pre:** Shift wraps midnight.
**Expected:** `endUtc > startUtc` (rolls forward 24h). Lateness/expected hours compute correctly across midnight.

#### TC-RPT-046: Auto-checkout at shift end + 1h
**Pre:** Alice doesn't check out. Shift ends 17:00.
**Expected:** Session auto-closed within the cron. `leftEarly` resolved correctly.

### 8.6 Exports

#### TC-RPT-050: PDF export (single user, 1 day)
**Steps:** `POST /v1/reports/export?format=pdf` body with single user + 1-day range. Wait for status `ready`. `GET /export/:id/download`.
**Expected:** Pre-signed URL renders a branded PDF with attendance + productivity + tasks + apps + KPIs. `disposition=inline` opens in browser; `attachment` forces download.

#### TC-RPT-051: PDF export (multi-user, 7 days)
**Expected:** PDF has user-grouped daily detail with banner per employee + a "User Range Summaries" section listing per-user averages.

#### TC-RPT-052: CSV export contains user range summary
**Expected:** Two header rows: daily detail + `USER_RANGE_SUMMARY` section.

#### TC-RPT-053: Export retention
**Expected:** Cron at 03:00 UTC removes exports older than `expiresAt`. After deletion, `GET /export/:id` returns 404.

#### TC-RPT-054: Export scope enforcement
**Steps:** Manager A tries to export user from Team B.
**Expected:** `403 FORBIDDEN`.

### 8.7 Daily Email Digests

#### TC-RPT-060: Employee daily email
**Pre:** Alice has yesterday's report and notification preference `dailySummary = true`.
**Steps:** Wait for 23:50 cron OR manually trigger.
**Expected:** Alice receives an HTML email with: status banner color-coded for `present`/`late`/etc., KPI tiles (active/idle/focus), top app, tasks completed, fairness note, CTA to portal.

#### TC-RPT-061: Off-day employees get correct email copy
**Pre:** Saturday for Mon–Fri user.
**Expected:** Email status banner says "Off day", does NOT say "you were absent".

#### TC-RPT-062: Manager digest with PDF attachment
**Pre:** `DAILY_DIGEST_EMAILS_ENABLED=true`. Org has 5 employees with reports.
**Expected:** Each manager and org_admin receives an HTML email with: org-wide top apps, attendance pills, employee leaderboard (top 12 by score), and a PDF attachment summarizing the day.

#### TC-RPT-063: Notification preference opt-out
**Pre:** User toggles off `emailEnabled` or `dailySummary`.
**Expected:** No email; no error in `notif-svc` log.

#### TC-RPT-064: Idempotency — double-trigger same org/date
**Steps:** Manually trigger the cron twice for the same date.
**Expected:** Manager digest sent **only once** (in-memory dedupe set). Logs reflect skip on second run.

### 8.8 KPI Alerts

#### TC-RPT-070: Threshold creates alert
**Pre:** Org admin creates threshold `idle_pct warning=30 critical=50`. Alice has idle 60%.
**Expected:** `KpiAlert` row with `severity='critical'`. Visible via `GET /v1/reports/alerts`.

#### TC-RPT-071: Exempt day suppresses productivity alert
**Pre:** Same threshold. Alice's day is a holiday.
**Expected:** No alert created.

#### TC-RPT-072: Low-confidence day suppresses productivity alert
**Pre:** Threshold for `productivity_pct < 30`. Alice has very low telemetry → `scoreConfidence='low'`.
**Expected:** No alert.

#### TC-RPT-073: Attendance alerts still fire on low-confidence days
**Pre:** Threshold for `late_checkin_count >= 1`. Alice was late but data is low-confidence.
**Expected:** Alert STILL fires (attendance not suppressed for low-confidence).

### 8.9 Targets

#### TC-RPT-080: Set monthly target
**Steps:** ORG_ADMIN `POST /v1/reports/targets` with `{ userId, metric, value, scope: 'monthly' }`.
**Expected:** Stored. Visible on user's report page progress bar.

---

## 9) Test Suite — Fairness & Edge Cases

#### TC-RPT-090: 100% compliance + n/a confidence on no-work day
**Pre:** Carol on her org-default shift, today is Saturday (off_day).
**Expected:** `attendance_compliance_pct = 100`, `scoreConfidence = 'n/a'`. Range KPIs **exclude** today.

#### TC-RPT-091: User assigned to two teams (membership conflict)
**Pre:** Bob is in Team A and Team B; both have shift assignments. Team A updated more recently.
**Expected:** Team A wins (most recently updated tie-breaker).

#### TC-RPT-092: Personal assignment with date window
**Pre:** Alice has personal shift effective `2026-01-01..2026-12-31` and the system date is `2025-12-31`.
**Expected:** Personal shift IGNORED (not yet effective). Team / org default used.

#### TC-RPT-093: Soft-deleted shift but assignment still active
**Pre:** Shift X is `isActive=false` but Alice's assignment row references it.
**Expected:** Resolver returns null for that ranking; falls through to next rank. (Confirms cascade rule + safe fallback.)

#### TC-RPT-094: Org without managers but with employees
**Pre:** All managers deactivated. `report.org_daily_digest_ready` event fires.
**Expected:** `notif-svc` logs "no recipients" and exits cleanly. No employee email impact.

#### TC-RPT-095: Mixed timezones
**Pre:** Org `Africa/Cairo` (UTC+2/3). Shift TZ also Cairo. User in EU connecting at 09:00 Cairo time = 08:00 Berlin.
**Expected:** Lateness uses Cairo; user is on time even if their local clock says 08:00.

#### TC-RPT-096: DST transition
**Pre:** Day on which DST starts/ends in shift TZ. Shift `09:00–17:00`.
**Expected:** `expectedShiftSecs` may differ by ±3600 because the shift duration in real seconds changes. No errors. Manual verification recommended.

#### TC-RPT-097: Daylight in workdays vs weekend in workdays
**Pre:** Org workweek Sun–Thu (`workdays=[0,1,2,3,4]`).
**Expected:** Friday and Saturday → `off_day`. Sunday → workday with normal lateness logic.

#### TC-RPT-098: Setting org default does not retroactively rewrite history
**Pre:** Yesterday already has reports generated. Today admin sets the default.
**Expected:** Yesterday's rows unchanged. Today's report (when it generates tonight) uses the new default.

#### TC-RPT-099: Workdays change applied mid-range
**Pre:** Workdays of an active shift changed from Mon–Fri to Sun–Thu mid-week.
**Expected:** Reports for days **before** the change aren't rewritten; reports for days **after** are computed with the new workdays. (Documented behavior; if rewrite is desired, that's a feature request.)

---

## 10) Test Suite — Performance / Reliability

#### TC-RPT-100: 1,000-user org daily cron
**Expected:** Cron completes within reasonable wall time (< 10 min on prod hardware), no OOM, no data loss. Per-user errors are logged but don't abort the whole org.

#### TC-RPT-101: Large export (90-day, 100-user)
**Expected:** Async path used (POST /export). PDF has many pages, doesn't time out. Memory stays under container limit (`mem_limit: 4g` for `migrations` profile but `report-svc` is separate; monitor).

#### TC-RPT-102: Cache hit on `/v1/reports/me` and `/v1/tasks/stats`
**Expected:** First call slower; second call within ~50 ms (Redis cache). Cache invalidates after manual `me/generate-daily`.

#### TC-RPT-103: NATS partial outage
**Expected:** Gateway returns `INTERNAL_ERROR: no subscribers listening...` for affected paths; UI shows "service unavailable" card without crashing.

#### TC-RPT-104: Idempotency of org digest under double cron
**Expected:** Set used (`digestSentByOrgDate`) prevents double email send.

---

## 11) Test Suite — Security & RBAC

#### TC-RPT-110: Employee cannot read others' reports
**Steps:** Alice calls `GET /v1/reports/user/<bob>`.
**Expected:** `403 FORBIDDEN`.

#### TC-RPT-111: Manager cannot read out-of-team users
**Steps:** Manager A calls `GET /v1/reports/user/<userInTeamB>`.
**Expected:** `403`.

#### TC-RPT-112: Org admin cannot read other orgs
**Steps:** Cross-org call (impossible with same JWT; verify via crafted token).
**Expected:** `403`.

#### TC-RPT-113: Manager cannot create thresholds
**Steps:** Manager `POST /v1/reports/thresholds`.
**Expected:** `403`.

#### TC-RPT-114: Manager cannot set org default shift
**Steps:** Manager `PUT /v1/time/shifts/default`.
**Expected:** `403`.

#### TC-RPT-115: Audit log records mutations
**Expected:** All POST/PUT/PATCH/DELETE on `/v1/reports/*`, `/v1/time/*` produce `audit_logs` rows.

#### TC-RPT-116: Pre-signed URLs expire
**Steps:** Wait past `presignExpiresAt` and reuse the URL.
**Expected:** AWS S3 returns 403 / SignatureExpired.

#### TC-RPT-117: PII handling in export
**Expected:** No `password_hash`, `mfa_secret`, or token shows up anywhere in export bundles or audit logs (admin-svc redaction list).

---

## 12) Test Data Templates

### 12.1 Shifts

```jsonc
// Mon–Fri, 09:00–17:00, Africa/Cairo
{
  "name": "Cairo Day",
  "startTime": "09:00",
  "endTime": "17:00",
  "timezone": "Africa/Cairo",
  "expectedHours": 8,
  "gracePeriodMins": 10,
  "workdays": [1, 2, 3, 4, 5]
}

// Sun–Thu, 08:00–16:00, Asia/Riyadh
{
  "name": "Riyadh Standard",
  "startTime": "08:00",
  "endTime": "16:00",
  "timezone": "Asia/Riyadh",
  "expectedHours": 8,
  "gracePeriodMins": 15,
  "workdays": [0, 1, 2, 3, 4]
}

// Overnight, 22:00–06:00, UTC
{
  "name": "Night Shift",
  "startTime": "22:00",
  "endTime": "06:00",
  "timezone": "UTC",
  "expectedHours": 8,
  "gracePeriodMins": 5,
  "workdays": [1, 2, 3, 4, 5]
}
```

### 12.2 Threshold

```jsonc
{
  "metricName": "idle_pct",
  "warningThreshold": 30,
  "criticalThreshold": 50,
  "isActive": true
}
```

### 12.3 Productivity Target

```jsonc
{
  "userId": "<uuid>",
  "metric": "tasksCompleted",
  "value": 20,
  "scope": "monthly"
}
```

---

## 13) Bug Reporting Template

When filing a bug, please include:

1. **Title** — concise: e.g., "Late detection fires on Saturday for Mon-Fri user".
2. **Environment** — staging / prod, build SHA, browser/agent if relevant.
3. **Test case ID** — e.g., `TC-RPT-014`.
4. **Pre-conditions** — user, role, shift assignment, leave, holiday.
5. **Steps** — exact API calls or UI clicks.
6. **Expected vs Actual** — both clearly.
7. **Evidence** — request/response JSON, screenshots, log lines (`requestId`).
8. **Impact** — severity (Blocker / Major / Minor) and affected roles.
9. **Compliance summary snapshot** — paste `GET /v1/time/compliance-summary?userId=...&date=...` output. This single field tells us 80% of report-related issues.

---

## 14) Glossary

| Term | Meaning |
|---|---|
| **Compliance summary** | The day's attendance + sessions + shift, returned by `time-svc.getComplianceSummary` |
| **Productivity report** | A persisted row in `productivity_reports` table |
| **Exempt day** | A day excluded from productivity averaging due to fairness rules (leave/holiday/off_day/no_telemetry) |
| **Score confidence** | `low`/`medium`/`high`/`n/a` — quality of data backing the day's score |
| **Cascade** | Personal → Team → Org Default shift selection priority |
| **Workdays** | Day-of-week array (`0=Sun…6=Sat`) for a shift; defines `expected_shift_secs > 0` |
| **Grace period** | Minutes after shift start before lateness fires |
| **Active vs Idle** | Active = user input within idle threshold; Idle = no input |
| **Focus** | Continuous active blocks of N+ minutes (configured per org) |
| **KPI alert** | Threshold-crossed event surfaced to managers |
| **Export bundle** | The JSON object produced by `productivity-export-data.service`, the canonical representation reused by PDF/CSV/digest |
| **Org default shift** | The fallback shift assignment with `userId=null` and `teamId=null`; used by anyone without specific assignment |
| **Daily digest** | The end-of-day email — employee personal version + manager/admin org-wide PDF version |

---

## Quick smoke run (1 day)

If the team has a 1-day smoke window, run only:

- `TC-RPT-001` (cron output)
- `TC-RPT-013` (no-shift safety)
- `TC-RPT-014` (workdays fairness)
- `TC-RPT-021` + `TC-RPT-022` (set + replace default)
- `TC-RPT-050` (export PDF)
- `TC-RPT-060` (employee email)
- `TC-RPT-110`–`TC-RPT-114` (RBAC)

Pass on these = release is shippable. Full suite recommended before any major rollout.

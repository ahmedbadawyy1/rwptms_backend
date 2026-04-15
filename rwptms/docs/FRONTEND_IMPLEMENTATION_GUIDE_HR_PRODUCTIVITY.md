# Frontend Implementation Guide - HR + Productivity System

This guide explains how to build the frontend side of the HR + Productivity platform in a professional way.

- What pages to build
- What widgets/components are needed
- Which APIs to call on each page
- What belongs to Employee portal vs Manager/Admin portal
- Frontend handling logic (state, polling, errors, permissions)

Use this together with:

- `docs/FRONTEND_API_CONTRACT_HR_PRODUCTIVITY.md`

---

## 1) Portal Split (Who sees what)

## Employee Portal

Employee should see:

- Check-in / Check-out
- Today summary
- Break controls
- Task timer controls
- My attendance history
- My disputes (create + track)
- My leave requests
- Explain my score
- My weekly trend
- My exports/downloads

Employee should **not** see:

- Team member sensitive app timeline
- KPI threshold config
- Org-wide compliance tables
- Policy CRUD (shifts, location policy, holidays, work mode)

## Manager/Admin Portal

Manager/Admin should see:

- Team attendance/compliance
- Team productivity and benchmark
- Dispute review queue
- Shift/location/work-mode policy management
- Leave approvals
- Holiday calendar management
- Targets management
- Alerts/thresholds (admin focus)
- Report exports (team/org level)

Org Admin extras:

- Threshold create/update/delete
- Org compliance and org reports

---

## 2) Frontend Architecture (Recommended)

- Use route-level guards by role:
  - `employee`
  - `manager`
  - `org_admin`
- Use one API client with:
  - bearer token interceptor
  - global error handler
  - request id propagation
- Normalize wrapped responses:
  - read from `response.data`
  - pagination from `response.meta`
- Use React Query (or equivalent) for:
  - caching
  - polling
  - invalidation after mutations

---

## 3) New Pages to Build

## Employee Pages

1. `Employee Home / Today`
- check-in/out card
- location readiness card
- today metrics card
- break + task timer mini widgets
- explain score preview

2. `My Attendance`
- sessions table
- timeline modal per session/day
- break history view

3. `My Productivity`
- daily score trend
- explain score details
- confidence + fairness flags panel

4. `My Leave`
- create leave request
- leave list + status

5. `My Disputes`
- create dispute form
- dispute status timeline

6. `My Reports`
- report list
- export button + download flow

## Manager/Admin Pages

1. `Team Dashboard`
- team attendance widgets
- productivity distribution
- benchmark percentile table

2. `Compliance Center`
- team/org compliance tables
- filters: date/team/status

3. `Dispute Review`
- queue list (pending/under_review)
- detail drawer + approve/reject

4. `Policy Management`
- shifts CRUD
- shift assignments CRUD
- location policy CRUD
- work mode policy CRUD
- holiday CRUD

5. `Leave Management`
- list + approve/reject

6. `Targets Management`
- team/user targets
- effective date ranges

7. `Reports & Export`
- analytics filters
- queue export
- status + download links

8. `Thresholds & Alerts` (org admin)
- threshold CRUD
- alerts list

---

## 4) New Widgets / Components Needed

## Shared Components

- `StatusBadge` (present/late/leave/holiday/absent)
- `ConfidenceBadge` (high/medium/low)
- `FairnessFlagChip`
- `PolicySummaryCard`
- `DateRangeFilter`
- `PaginatedTable`
- `RoleGate`
- `ApiErrorBanner` (shows server `code` + `message`)

## Employee Widgets

- `CheckinRequirementsWidget`
- `CheckinCheckoutWidget`
- `BreakControlWidget`
- `TaskTimerWidget`
- `TodayProductivityWidget`
- `ExplainScoreWidget`
- `DisputeQuickFormWidget`

## Manager/Admin Widgets

- `TeamBenchmarkWidget`
- `ComplianceHeatmapWidget`
- `DisputeReviewPanel`
- `PolicyCrudTabs`
- `TargetEditor`
- `ExportJobsWidget`

---

## 5) API Map by Frontend Feature

## Employee Home / Today

- `GET /time/checkin-requirements/me`
- `GET /time/session/validate`
- `GET /time/summary/today`
- `GET /reports/explain-score`
- `POST /time/checkin`
- `POST /time/checkout`
- `POST /time/break/start`
- `POST /time/break/end`

## Attendance history

- `GET /time/sessions`
- `GET /time/timeline`
- `GET /time/breaks`

## Employee disputes

- `GET /time/disputes`
- `POST /time/disputes`
- `DELETE /time/disputes/:id`

## Leave

- `GET /time/leave-requests`
- `POST /time/leave-requests`
- `DELETE /time/leave-requests/:id`

## Employee reports/export

- `GET /reports/me`
- `POST /reports/export`
- `GET /reports/export/:exportId`
- `GET /reports/export/:exportId/download`

## Manager compliance/insight

- `GET /reports/compliance/team/:teamId`
- `GET /reports/compliance/org` (org admin)
- `GET /reports/team-benchmark`
- `GET /reports/analytics/advanced`
- `GET /reports/manager-dashboard`

## Policy CRUD (manager/admin)

- shifts:
  - `GET/POST/PATCH/DELETE /time/shifts`
- shift assignments:
  - `GET/POST/DELETE /time/shift-assignments`
- location policies:
  - `GET/POST/PATCH/DELETE /time/location-policies`
- work mode policies:
  - `GET/POST/PATCH/DELETE /time/work-mode-policies`
- holidays:
  - `GET/POST/PATCH/DELETE /time/holidays`

## Dispute review (manager/admin)

- `GET /time/disputes?status=pending`
- `PATCH /time/disputes/:id/review`

## Leave approvals

- `GET /time/leave-requests`
- `PATCH /time/leave-requests/:id`

## Targets

- `GET /reports/targets`
- `POST /reports/targets`

## Thresholds & alerts (org admin)

- `GET /reports/alerts`
- `POST /reports/thresholds`
- `PATCH /reports/thresholds/:id`
- `DELETE /reports/thresholds/:id`

---

## 6) Frontend Handling Logic (Professional)

## Check-in flow

1. On page load, call `GET /time/checkin-requirements/me`.
2. If `enforceOnCheckin = true`, request browser geolocation before enabling check-in button.
3. Submit `POST /time/checkin` with lat/lng/accuracy.
4. If server returns `LOCATION_OUT_OF_RANGE`, show actionable message with map hint.
5. Invalidate:
   - session status query
   - today summary query
   - explain score query

## Check-out flow

1. Confirm active session.
2. Submit `POST /time/checkout`.
3. Show computed totals (work/overtime/productivity).
4. Invalidate attendance, summary, reports.

## Export flow (PDF)

1. Call `POST /reports/export` with `format: "pdf"`.
2. Poll `GET /reports/export/:exportId` every 3-5 sec.
3. When status becomes `ready`, call `GET /reports/export/:exportId/download`.
4. Redirect browser to returned `downloadUrl`.

## Dispute flow

1. Employee submits dispute with category + reason.
2. Manager reviews in queue with clear action audit.
3. Update local cache for both employee and manager views.

## Offline reconcile flow (if desktop/mobile tracker)

1. Store events locally when offline.
2. On reconnect call `POST /time/reconcile/offline`.
3. If response `status = conflict`, show "Needs review" badge + support action.

---

## 7) Permission UI Rules

- Hide manager/admin menus for employee.
- Disable policy actions if role is not allowed.
- Respect backend redaction for sensitive activity details.
- Never expose raw sensitive app names for unauthorized roles.

---

## 8) Suggested Navigation (Production-ready)

## Employee Sidebar

- Today
- Attendance
- Productivity
- Leave
- Disputes
- Reports

## Manager Sidebar

- Team Dashboard
- Compliance
- Disputes
- Leave Requests
- Policies
- Targets
- Reports

## Org Admin Sidebar

- All Manager sections +
- Thresholds & Alerts
- Org Reports

---

## 9) QA / UAT Scenarios to Verify

- Check-in with/without enforced location.
- Late check-in and early checkout reflected in summary.
- Leave day does not show false absence.
- Holiday day does not penalize productivity.
- Dispute lifecycle complete with audit.
- Export PDF flow end-to-end.
- Role redaction: employee cannot view sensitive team app details.
- Confidence low report triggers human-review indicator.

---

## 10) Frontend MVP Rollout Order

1. Employee Today + check-in/out + summary
2. Attendance history + timeline
3. Explain score page
4. Dispute + leave pages
5. Manager dashboard + compliance + dispute review
6. Policy CRUD screens
7. Targets + export + thresholds/alerts

This order gives fast business value while keeping implementation controlled and professional.

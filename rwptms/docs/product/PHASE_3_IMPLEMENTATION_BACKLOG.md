# Phase 3 — Time and Workforce Intelligence Backlog

**Depends on:** Phase 0–2 complete (backend + portal audit PASS WITH GAPS accepted)  
**Strategy:** [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](./TASKIO_GLOBAL_PRODUCT_STRATEGY.md)  
**Principles:** [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md)  
**Events:** [TASKIO_EVENT_CATALOG.md](./TASKIO_EVENT_CATALOG.md)  
**Portal FE handoff:** [../frontend/12-TIME-PHASE-3-PORTAL-HANDOFF.md](../frontend/12-TIME-PHASE-3-PORTAL-HANDOFF.md)

**Rule:** Do not start Phase 4 (AI) until Phase 3 exit criteria are green.

---

## Tracking

| Epic | Title | Owner services | Status |
|------|-------|----------------|--------|
| P3-E1 | Timesheet period + draft from worklogs (+ billable + rounding) | `time-svc`, `task-svc`, `gateway` | Backend done |
| P3-E2 | Submit / approve / reject + freeze + reopen + audit | `time-svc`, `task-svc`, `notif-svc`, `gateway` | Backend done |
| P3-E3 | Planned vs actual hours | `report-svc`, `gateway` | Backend done |
| P3-E4 | Rate cards + utilization / cost + billable-by-project | `time-svc`, `report-svc`, `gateway` | Backend done |
| P3-E5 | Productivity privacy modes | `report-svc`, `gateway` | Backend done |
| P3-E6 | Policy, reminders, CSV export, overtime | `time-svc`, `notif-svc`, `gateway` | Backend done |

---

## Conventions (locked)

- Period = calendar week **Monday–Sunday** (user timezone).
- One `timesheet_periods` row per `(organization_id, user_id, period_start)`.
- Draft entries rebuild from issue worklogs; submit snapshots totals (optional rounding).
- Approve locks period + freezes matching worklogs in `task-svc`.
- Reopen (manager/org_admin) → draft + unfreeze + audit (when policy allows).

---

## P3-E1 — Period + draft

### Acceptance criteria

- [x] Schema: periods, entries (billable flag)
- [x] Get-or-create current week; list mine; get detail; rebuild; patch entry
- [x] Range worklog query from task-svc

### API

- `GET /v1/time/timesheets/current`
- `GET /v1/time/timesheets`
- `GET /v1/time/timesheets/:periodId`
- `POST /v1/time/timesheets/:periodId/rebuild`
- `PATCH /v1/time/timesheets/:periodId/entries/:entryId`

---

## P3-E2 — Approval + freeze

### Acceptance criteria

- [x] State machine draft → submitted → approved | rejected → draft; reopen approved → draft
- [x] Block submit when open task timers
- [x] Pending queue for managers
- [x] Worklog freeze / unfreeze
- [x] Audit trail
- [x] Notifications on submit / approve / reject / reopen

### API

- `POST …/submit|approve|reject|reopen`
- `GET …/pending`
- `GET …/:periodId/audit`

---

## P3-E3 — Planned vs actual

### API

- `GET /v1/reports/planned-vs-actual?projectId=&from=&to=&userId?`

---

## P3-E4 — Rates / utilization / client billable

### API

- `GET|POST|PATCH|DELETE /v1/time/rate-cards`
- `GET /v1/reports/utilization?from=&to=&userId?`
- `GET /v1/reports/billable-by-project?from=&to=&projectId?`

---

## P3-E5 — Productivity privacy

### API

- `GET|PATCH /v1/reports/productivity-privacy` (org_admin)

Modes: `full` | `aggregate` | `off`

---

## P3-E6 — Completeness pack

### API

- `GET|PATCH /v1/time/timesheet-policy`
- `GET /v1/time/timesheets/:periodId/export.csv`
- Daily reminder cron → `timesheet.reminder`
- Overtime seconds on period detail + utilization

---

## Exit criteria

1. All gateway routes above return envelope success for happy path.
2. Cross-tenant period access → NOT_FOUND.
3. Frozen worklog create → TIMESHEET_LOCKED.
4. Event catalog documents timesheet.* events.
5. Portal handoff `12-TIME-PHASE-3-PORTAL-HANDOFF.md` complete.
6. No Phase 4 AI started in this workstream.

---

## Out of scope

AI, payroll/GL, multi-currency, PDF invoice, new microservice, SSO/SCIM, non-Monday week start (field reserved only).

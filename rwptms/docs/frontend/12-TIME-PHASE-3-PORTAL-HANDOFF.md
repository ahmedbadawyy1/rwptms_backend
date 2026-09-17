# Phase 3 — Time & Workforce — Portal Frontend Handoff

**Audience:** Frontend engineers (`portal/rwptms-portal`)  
**Backend status:** Phase 3 timesheet / utilization APIs on gateway  
**Depends on:** Phases 0–2 portal — [11-PM-PORTAL-COMPLETENESS.md](./11-PM-PORTAL-COMPLETENESS.md)  
**Backlog:** [PHASE_3_IMPLEMENTATION_BACKLOG.md](../product/PHASE_3_IMPLEMENTATION_BACKLOG.md)  
**Events:** [TASKIO_EVENT_CATALOG.md](../product/TASKIO_EVENT_CATALOG.md)

| | |
|--|--|
| **API plane** | Gateway `/v1/*` |
| **Envelope** | `{ success: true, data, meta?, request_id? }` (CSV export is raw `text/csv`) |
| **Auth** | Workspace JWT |

**Out of scope:** Phase 4 AI, payroll/GL, PDF invoices, multi-currency.

---

## 1. What to build

| Priority | Screen | API |
|----------|--------|-----|
| P0 | My timesheet (current week) | `GET /v1/time/timesheets/current` |
| P0 | Rebuild from worklogs | `POST /v1/time/timesheets/:id/rebuild` |
| P0 | Edit billable / note / manual seconds | `PATCH …/entries/:entryId` |
| P0 | Submit week | `POST …/submit` |
| P0 | Manager pending queue | `GET /v1/time/timesheets/pending` |
| P0 | Approve / reject | `POST …/approve` · `POST …/reject` |
| P1 | Reopen + audit trail | `POST …/reopen` · `GET …/audit` |
| P1 | Org timesheet policy | `GET|PATCH /v1/time/timesheet-policy` |
| P1 | Rate cards | `/v1/time/rate-cards` |
| P1 | CSV export | `GET …/export.csv` |
| P1 | Planned vs actual | `GET /v1/reports/planned-vs-actual` |
| P1 | Utilization + cost | `GET /v1/reports/utilization` |
| P1 | Billable by project | `GET /v1/reports/billable-by-project` |
| P2 | Productivity privacy (admin) | `GET|PATCH /v1/reports/productivity-privacy` |

---

## 2. Suggested routes

| Route | Purpose |
|-------|---------|
| `/time/timesheets` | My periods list + current week editor |
| `/time/timesheets/pending` | Manager approval queue |
| `/settings/timesheets` | Policy + rate cards (manager/org_admin) |
| `/reports/planned-vs-actual` | Estimate vs logged |
| `/reports/utilization` | Hours vs capacity + overtime |
| `/reports/billable` | Client billable rollup |

---

## 3. TypeScript contracts

```typescript
type TimesheetStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

interface TimesheetEntry {
  id: string;
  periodId: string;
  organizationId: string;
  issueId: string | null;
  projectId: string | null;
  workDate: string; // YYYY-MM-DD
  seconds: number;
  source: 'worklog' | 'manual' | 'timer';
  note: string | null;
  billable: boolean;
}

interface TimesheetPeriod {
  id: string;
  organizationId: string;
  userId: string;
  periodStart: string; // Monday YYYY-MM-DD
  periodEnd: string;   // Sunday
  status: TimesheetStatus;
  totalSeconds: number;
  billableSeconds: number;
  overtimeSeconds: number;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  managerNote: string | null;
  entries?: TimesheetEntry[];
}

interface TimesheetPolicy {
  organizationId: string;
  weekStartsOn: number; // 1 = Monday (locked v1)
  dueWeekday: number;   // 5 = Friday
  reminderHourLocal: number;
  roundingMinutes: 0 | 1 | 5 | 15;
  requireCommentOnManual: boolean;
  allowReopen: boolean;
  overtimeThresholdSeconds: number | null;
}

interface RateCard {
  id: string;
  organizationId: string;
  userId: string | null; // null = org default
  currency: string;      // ISO, e.g. USD (display only; no FX)
  hourlyRateCents: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}

type ProductivityPrivacyMode = 'full' | 'aggregate' | 'off';
```

---

## 4. State machine (UI)

```
draft ──submit──► submitted ──approve──► approved (locked)
                      │
                      └──reject──► rejected ──► editable (treated as draft)
approved ──reopen(reason)──► draft   // manager only if policy.allowReopen
```

- Disable edit when `submitted` or `approved`.
- Show open-timer warning before submit (API returns `OPEN_TIMERS` / validation).
- On approve, worklogs in that week for the user become frozen (`TIMESHEET_LOCKED` on add).

---

## 5. Roles

| Action | employee | manager | org_admin |
|--------|----------|---------|-----------|
| Own sheet CRUD (draft) | yes | yes | yes |
| Submit own | yes | yes | yes |
| Pending / approve / reject / reopen | — | yes | yes |
| Policy + rate cards | — | yes* | yes |
| Productivity privacy | — | — | yes |

\* Managers may manage rate cards; tighten in portal if product prefers org_admin-only.

---

## 6. Notifications

| Type | When |
|------|------|
| `timesheet_submitted` | Employee submits → managers |
| `timesheet_reviewed` | Approve/reject → employee |
| `timesheet_reopened` | Reopen → employee |
| `timesheet_reminder` | Due-day cron → employee with draft |

Deep links: `timesheets?periodId=` / `timesheets/pending?periodId=`.

---

## 7. QA checklist

- [ ] Current week get-or-create is idempotent
- [ ] Rebuild replaces draft lines from worklogs; preserves manual edits policy (rebuild clears auto lines)
- [ ] Submit blocked with open timer
- [ ] Approve freezes further worklogs for those dates
- [ ] Reopen unfreezes + audit row
- [ ] Cross-org period id → 404
- [ ] CSV downloads for approved (or manager any)
- [ ] Privacy `off` hides individual productivity on manager dashboard
- [ ] Utilization uses **approved** hours only

---

## 8. Explicit non-goals

- AI anomaly / coaching (Phase 4)
- Payroll file formats / tax
- PDF timesheet
- Changing week start away from Monday

# time-svc — Customer SaaS Portal

**Gateway:** `/v1/time`  
**Entitlements:** `hr.attendance`, `hr.leave`, `hr.shifts`, `hr.disputes`

---

## 1. Roles matrix

| Feature | employee | manager | org_admin |
|---------|:--------:|:-------:|:---------:|
| Check-in / out | ✓ | ✓ | ✓ |
| Breaks | ✓ | ✓ | ✓ |
| My sessions | ✓ | ✓ | ✓ |
| Task timer | ✓ | ✓ | ✓ |
| Request leave | ✓ | ✓ | ✓ |
| Approve leave | — | ✓ | ✓ |
| Team attendance | — | ✓ | ✓ |
| Shifts / holidays | — | ✓ | ✓ |
| Disputes (file) | ✓ | ✓ | ✓ |
| Disputes (resolve) | — | ✓ | ✓ |
| Location/work-mode policies | — | — | ✓ |

---

## 2. Pages

| Route | APIs |
|-------|------|
| `/employee/time` | checkin, checkout, breaks, today session |
| `/employee/time/leave` | leave requests |
| `/employee/time/history` | past sessions |
| `/admin/time/team` | team attendance grid |
| `/admin/time/leave` | approval queue |
| `/admin/time/shifts` | shift CRUD |
| `/admin/time/holidays` | holiday calendar |
| `/admin/time/disputes` | dispute queue |
| `/admin/settings/attendance` | policies (org_admin) |

---

## 3. API reference (key endpoints)

**Prefix:** `/v1/time`

| Method | Path | Role |
|--------|------|------|
| POST | `/time/checkin` | all |
| POST | `/time/checkout` | all |
| POST | `/time/breaks/start`, `/breaks/end` | all |
| GET | `/time/sessions`, `/sessions/today` | all |
| GET | `/time/attendance/summary` | all |
| POST | `/time/task-sessions/start`, `stop` | all |
| GET/POST | `/time/leave` | all / approve manager+ |
| PATCH | `/time/leave/:id/approve`, `reject` | manager+ |
| GET/POST/PATCH | `/time/shifts` | manager+ |
| GET/POST | `/time/shift-assignments` | manager+ |
| GET/POST | `/time/holidays` | manager+ |
| GET/POST | `/time/disputes` | all |
| PATCH | `/time/disputes/:id/resolve` | manager+ |
| GET | `/time/team/sessions`, `/team/attendance` | manager+ |
| GET/PATCH | `/time/policies/location`, `/work-mode` | org_admin |
| GET/POST | `/time/reconcile` | manager+ |

---

## 4. Check-in widget (employee home)

States: `not_started` | `working` | `on_break` | `finished`

```
┌──────────────────────────────┐
│  🟢 Working since 9:02 AM      │
│  [ Start break ] [ Check out ] │
└──────────────────────────────┘
```

Disable double check-in. Show timezone from user profile.

---

## 5. Team attendance grid (manager)

| Column | Source |
|--------|--------|
| Employee | user name |
| Status | checked in / out / absent |
| Hours today | computed |
| Late | policy flag |

Date range picker → `GET /time/team/attendance?from&to`.

---

## 6. Checklist

- [ ] Check-in/out widget on employee dashboard
- [ ] Break controls
- [ ] Leave request form + manager approval
- [ ] Shift planner UI
- [ ] Dispute filing + resolution
- [ ] Entitlement gates on HR nav items

**Deep dive:** [api/05-time.md](../../../api/05-time.md) · [api/14-work-session-portal.md](../../../api/14-work-session-portal.md)

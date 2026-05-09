# Frontend Guide — Shifts, Workdays & Org Default Shift

> Release: `ShiftWorkdays1741000000000`
> Backend services touched: `time-svc`, `gateway`, `admin-svc`
> Roles affected: `ORG_ADMIN` (mutate), `MANAGER` (read), `EMPLOYEE` (read‑only side effects)

This document is the single source of truth for the frontend on:

1. The new `workdays` field on every shift.
2. The new org‑wide **default shift** concept and its three endpoints.
3. The new `scope` field on shift assignments.
4. What changes for managers/admins in the UI.
5. What changes for employees (status pills, reports, emails).

Use this guide for the following pages:

- `/admin/policy-management` (Shifts, Shift assignments tabs)
- `/admin/settings` → **Work Schedule** tab
- `/admin/audit-logs`
- `/me/reports` (employee read-only)

---

## 1) Concept Recap (read this first)

A `Shift` defines **when** an employee owes work: start time, end time, timezone, working days of the week, expected hours, and a grace period that gates lateness.

A `ShiftAssignment` is the row that says "this shift applies to *that* user / team / everyone" for a given date range. The backend's resolver picks the right shift for a given user-date using this priority:

| Rank | Match | Stored as |
|---|---|---|
| 3 (highest) | Direct user assignment | `userId` set |
| 2 | Team assignment (user is a member) | `teamId` set, `userId` null |
| 1 (fallback) | **Org default** | both `userId` and `teamId` are `null` |

> When two assignments tie on rank, the one with the most recent `updatedAt` wins.

If **no** assignment matches at all, the user is treated as having no schedule — they can still check in but no late detection / overtime / expected‑hours apply.

---

## 2) Type Definitions (drop into your shared `types/time.ts`)

```typescript
export type Workday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
// 0 = Sunday, 1 = Monday, … 6 = Saturday.
// Default when omitted: [1, 2, 3, 4, 5] (Mon–Fri).

export interface Shift {
  id: string;
  organizationId: string;
  name: string;
  startTime: string;        // "HH:mm" 24-hour, in shift's timezone
  endTime: string;          // "HH:mm" 24-hour, in shift's timezone
  timezone: string;         // IANA TZ, e.g. "Africa/Cairo"
  expectedHours: string;    // numeric string, e.g. "8.00"
  gracePeriodMins: number;  // minutes after startTime before lateness fires
  workdays: Workday[];      // NEW. The days of the week the shift applies.
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ShiftAssignmentScope = 'user' | 'team' | 'org_default';

export interface ShiftAssignment {
  id: string;
  organizationId: string;
  shiftId: string;
  userId: string | null;
  teamId: string | null;
  startDate: string | null; // "YYYY-MM-DD" or null = open-ended
  endDate: string | null;
  isActive: boolean;
  scope?: ShiftAssignmentScope; // NEW — only present on list responses
  createdAt: string;
  updatedAt: string;
}

export interface OrgDefaultShiftResponse {
  hasDefault: boolean;
  assignment: ShiftAssignment | null;
  shift: Shift | null;
}
```

All responses are wrapped by your standard `ApiSuccessEnvelope<T>` (`{ data, meta?, requestId }`).

---

## 3) Existing endpoints — what changed

These endpoints already exist on the FE; they now return additional fields. Existing FE code keeps working unchanged.

### 3.1 `GET /v1/time/shifts` · `POST /v1/time/shifts` · `PATCH /v1/time/shifts/:id`

`Shift` now carries `workdays: number[]`.

```jsonc
// before
{
  "id": "shf_1", "name": "Morning",
  "startTime": "09:00", "endTime": "17:00",
  "timezone": "Africa/Cairo", "expectedHours": "8.00",
  "gracePeriodMins": 10, "isActive": true
}

// now
{
  "id": "shf_1", "name": "Morning",
  "startTime": "09:00", "endTime": "17:00",
  "timezone": "Africa/Cairo", "expectedHours": "8.00",
  "gracePeriodMins": 10,
  "workdays": [1, 2, 3, 4, 5],   // NEW
  "isActive": true
}
```

When **creating** a shift, `workdays` is optional and defaults to Mon–Fri:

```http
POST /v1/time/shifts
Authorization: Bearer <ORG_ADMIN-jwt>
Content-Type: application/json

{
  "name": "Cairo Day",
  "startTime": "09:00",
  "endTime": "17:00",
  "timezone": "Africa/Cairo",
  "expectedHours": 8,
  "gracePeriodMins": 10,
  "workdays": [0, 1, 2, 3, 4]   // optional. Sun-Thu in this example
}
```

**Validation rules (backend rejects with 400 if violated):**

- `startTime`/`endTime` must match `HH:mm` 24-hour format (`09:00`, not `9:00am`).
- `workdays`: array of unique integers in `0..6`, max 7 items.
- `expectedHours` ≥ 0.
- `gracePeriodMins` ≥ 0.

**FE actions:**

- Add a workdays multi-select to the create/edit modal. **Reuse the chip selector you already have on Org Settings → Work Schedule** (see screenshot referenced as Spot #1 in §6 below).
- Display the workdays as a short label on each row, e.g. `09:00 – 17:00 · Africa/Cairo · Mon–Fri`. See helper in §8.

### 3.2 `GET /v1/time/shift-assignments`

Items now include a derived `scope` field. Nothing existing changed.

```jsonc
// item (new shape)
{
  "id": "asg_1",
  "shiftId": "shf_1",
  "userId": null,
  "teamId": null,
  "isActive": true,
  "scope": "org_default",   // NEW — "user" | "team" | "org_default"
  ...
}
```

**FE actions:**

- Render a colored badge driven by `scope`:
  - `user` → label "Personal", neutral/gray
  - `team` → label "Team: <team name>", primary/blue
  - `org_default` → label "**Org Default**", purple/primary, slightly bolder
- (Recommended) Sort `org_default` rows last so personal/team rows are more visible.

### 3.3 `DELETE /v1/time/shifts/:id`

Response now reports how many assignments were deactivated as a side effect. (Cascade behavior is new — deleting a shift now deactivates any assignment that pointed to it, including the org default if it pointed to that shift.)

```jsonc
// before
{ "success": true }

// now
{ "success": true, "deactivatedAssignments": 3 }
```

**FE action:** show a toast like *"Shift deleted. 3 assignment(s) were also deactivated."* — purely informational.

### 3.4 Compliance/Reports endpoints — values you receive may differ

No shape change. But because of the new `workdays` rules, the values you read for some users will shift:

- `attendanceStatus`: `'off_day'` is now returned more often (e.g. weekend for a Mon‑Fri shift). Make sure your status-color table maps it (it almost certainly already does, since `off_day` was already in use for "no shift / holiday / leave" days).
- `expectedShiftSecs`: returns `0` on a non-workday. Lateness/overtime gates already handle this.
- `scoreConfidence`: returns `'n/a'` more often (non-workdays now trigger fairness "n/a", same as exempt days).

**FE action:** none required. If you currently render `'absent'` and `'off_day'` differently (e.g., red vs gray), that's already correct — you'll just see more `off_day` values.

---

## 4) New Endpoints — Org Default Shift

All three endpoints are mounted at `/v1/time/shifts/default`. Order matters: they must be matched **before** `/shifts/:id` (the backend already does that — just be aware on the FE not to greedy-route).

| Method | Path | Roles | Purpose |
|---|---|---|---|
| GET | `/v1/time/shifts/default` | MANAGER, ORG_ADMIN | Read current default |
| PUT | `/v1/time/shifts/default` | ORG_ADMIN | Promote a shift as default |
| DELETE | `/v1/time/shifts/default` | ORG_ADMIN | Remove default |

### 4.1 `GET /v1/time/shifts/default`

```http
GET /v1/time/shifts/default
Authorization: Bearer <jwt>
```

```jsonc
// 200 OK — when no default is configured
{
  "data": {
    "hasDefault": false,
    "assignment": null,
    "shift": null
  },
  "requestId": "..."
}

// 200 OK — when one is configured
{
  "data": {
    "hasDefault": true,
    "assignment": {
      "id": "asg_org_def",
      "shiftId": "shf_1",
      "userId": null,
      "teamId": null,
      "isActive": true,
      "startDate": null,
      "endDate": null,
      ...
    },
    "shift": {
      "id": "shf_1",
      "name": "Org Default",
      "startTime": "09:00",
      "endTime": "17:00",
      "timezone": "Africa/Cairo",
      "expectedHours": "8.00",
      "gracePeriodMins": 10,
      "workdays": [1,2,3,4,5],
      "isActive": true
    }
  }
}
```

### 4.2 `PUT /v1/time/shifts/default`

Promote an **existing** shift as the org default. Idempotent and atomic — replaces any prior default in a single SERIALIZABLE transaction.

```http
PUT /v1/time/shifts/default
Authorization: Bearer <ORG_ADMIN-jwt>
Content-Type: application/json

{ "shiftId": "<existing-shift-uuid>" }
```

Same response shape as `GET`, with `hasDefault: true`.

**Errors:**

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | `shiftId` missing or empty |
| 404 | `NOT_FOUND` | Shift doesn't exist or is `isActive=false` |
| 403 | `FORBIDDEN` | Caller is not `ORG_ADMIN` |

### 4.3 `DELETE /v1/time/shifts/default`

```http
DELETE /v1/time/shifts/default
Authorization: Bearer <ORG_ADMIN-jwt>
```

```jsonc
// 200 OK
{ "data": { "success": true, "cleared": 1 } }
// "cleared" is 0 if no default was configured, 1 if one was deactivated.
```

> ⚠️ **UX warning to surface in the FE:** clearing the default removes the safety net for users without specific shifts. Show a confirm modal saying *"Users without a personal or team shift will no longer have lateness, overtime, or expected hours calculated until you set a default again."*

---

## 5) Recommended TypeScript API Client

```typescript
// api/time-shifts.ts
import { http } from '@/lib/http';
import type {
  Shift,
  ShiftAssignment,
  OrgDefaultShiftResponse,
  Workday,
} from '@/types/time';

export interface CreateShiftBody {
  name: string;
  startTime: string;        // "HH:mm"
  endTime: string;          // "HH:mm"
  timezone?: string;
  expectedHours?: number;
  gracePeriodMins?: number;
  workdays?: Workday[];
  isActive?: boolean;
}

export type UpdateShiftBody = Partial<CreateShiftBody>;

export const shiftsApi = {
  list: () =>
    http.get<{ data: Shift[] }>('/v1/time/shifts'),

  create: (body: CreateShiftBody) =>
    http.post<{ data: Shift }>('/v1/time/shifts', body),

  update: (id: string, body: UpdateShiftBody) =>
    http.patch<{ data: Shift }>(`/v1/time/shifts/${id}`, body),

  remove: (id: string) =>
    http.delete<{ data: { success: true; deactivatedAssignments: number } }>(
      `/v1/time/shifts/${id}`,
    ),

  listAssignments: (params?: { userId?: string; teamId?: string }) =>
    http.get<{ data: ShiftAssignment[] }>('/v1/time/shift-assignments', {
      params,
    }),
};

export const orgDefaultShiftApi = {
  get: () =>
    http.get<{ data: OrgDefaultShiftResponse }>('/v1/time/shifts/default'),

  set: (shiftId: string) =>
    http.put<{ data: OrgDefaultShiftResponse }>('/v1/time/shifts/default', {
      shiftId,
    }),

  clear: () =>
    http.delete<{ data: { success: true; cleared: number } }>(
      '/v1/time/shifts/default',
    ),
};
```

---

## 6) UI Wiring — three concrete spots

### Spot #1 — Org Settings → Work Schedule (recommended primary entry)

You already have this page (Working Hours start/end + Work days chips). Wire its **Save** button to the org-default flow:

```typescript
async function saveWorkSchedule(form: {
  startTime: string;     // "09:00"
  endTime: string;       // "17:00"
  workdays: Workday[];   // [1,2,3,4,5]
  timezone?: string;
  expectedHours?: number;
  gracePeriodMins?: number;
}) {
  const current = await orgDefaultShiftApi.get();

  if (current.data.hasDefault && current.data.shift) {
    // Update the existing default shift in place
    await shiftsApi.update(current.data.shift.id, {
      startTime: form.startTime,
      endTime: form.endTime,
      workdays: form.workdays,
      timezone: form.timezone,
      expectedHours: form.expectedHours,
      gracePeriodMins: form.gracePeriodMins,
    });
  } else {
    // Create the shift, then promote it as default
    const created = await shiftsApi.create({
      name: 'Org Default',
      startTime: form.startTime,
      endTime: form.endTime,
      workdays: form.workdays,
      timezone: form.timezone ?? 'UTC',
      expectedHours: form.expectedHours ?? 8,
      gracePeriodMins: form.gracePeriodMins ?? 10,
    });
    await orgDefaultShiftApi.set(created.data.id);
  }

  toast.success('Work schedule saved.');
}
```

**Initial load** of the page should call `orgDefaultShiftApi.get()` and pre-fill the form from `data.shift` if `hasDefault === true`. If `hasDefault === false`, default the form to `09:00–17:00` Mon–Fri.

### Spot #2 — Policy Management → Shifts

1. **Banner at the top** of the Shifts tab:
   ```
   ┌──────────────────────────────────────────────────────────┐
   │  ⓘ Org Default Shift: gemy (09:00–17:00, Mon–Fri)        │
   │     Used as fallback for users without a personal shift. │
   │                                          [Change] [Clear]│
   └──────────────────────────────────────────────────────────┘
   ```
   Built from `orgDefaultShiftApi.get()`. If `hasDefault === false`, render a **Set Default** CTA that opens a "pick a shift" picker calling `orgDefaultShiftApi.set(shiftId)`.

2. **Per-row action** in the Shifts table — add a "Set as Default" item to the kebab menu. On click → `orgDefaultShiftApi.set(row.id)` → refresh the banner.

3. **Display workdays** in each row, alongside start/end. Don't render the column when `workdays.length === 7` (that's "every day"); render `Mon–Fri` instead of `Mon, Tue, Wed, Thu, Fri` for the common cases (see helper in §8).

### Spot #3 — Policy Management → Shift Assignments

For each row, derive the badge from `scope`:

```tsx
function ScopeBadge({ scope }: { scope?: ShiftAssignmentScope }) {
  switch (scope) {
    case 'user':        return <Badge color="gray">Personal</Badge>;
    case 'team':        return <Badge color="blue">Team</Badge>;
    case 'org_default': return <Badge color="purple" bold>Org Default</Badge>;
    default:            return null;
  }
}
```

(Recommended) sort the table so `org_default` rows are last; they're the catch-all and shouldn't dominate the view.

---

## 7) Audit Logs — what new entries appear

Two new actions are emitted on `audit.log` when an admin changes the org default. They appear in `GET /v1/admin/audit-logs` with the standard envelope:

```jsonc
{
  "action": "set_default_shift",
  "resourceType": "shift_assignment",
  "resourceId": "asg_new",
  "oldValues": { "assignmentId": "asg_old", "shiftId": "shf_old", "shiftName": "Old" },
  "newValues": {
    "assignmentId": "asg_new", "shiftId": "shf_new", "shiftName": "New",
    "startTime": "09:00", "endTime": "17:00", "timezone": "Africa/Cairo",
    "workdays": [0,1,2,3,4]
  },
  ...
}
```

| Action | When |
|---|---|
| `set_default_shift` | Admin called `PUT /v1/time/shifts/default` |
| `clear_default_shift` | Admin called `DELETE /v1/time/shifts/default` |

**FE action:** if your audit log page filters by `action`, add these two values to the dropdown. If you render `oldValues`/`newValues` already, no further work is needed — the diff is human-readable as-is.

---

## 8) Helpers (drop into `lib/workdays.ts`)

```typescript
import type { Workday } from '@/types/time';

const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const LONG  = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'] as const;

/**
 * Format a workdays array as a compact human label.
 * - [1,2,3,4,5] -> "Mon–Fri"
 * - [0,1,2,3,4] -> "Sun–Thu"
 * - [0,6]       -> "Weekend"
 * - []          -> "—"
 * - mixed       -> "Mon, Wed, Fri"
 */
export function formatWorkdays(days: Workday[] | undefined | null): string {
  if (!Array.isArray(days) || days.length === 0) return '—';
  const sorted = [...days].sort((a, b) => a - b);

  if (sorted.length === 7) return 'Every day';
  if (sorted.length === 2 && sorted[0] === 0 && sorted[1] === 6) return 'Weekend';
  if (sorted.length === 5 && sorted.every((d, i) => d === i + 1)) return 'Mon–Fri';
  if (sorted.length === 5 && sorted.every((d, i) => d === i)) return 'Sun–Thu';

  return sorted.map((d) => SHORT[d]).join(', ');
}

export function formatWorkdaysFull(days: Workday[]): string[] {
  return [...days].sort((a, b) => a - b).map((d) => LONG[d]);
}

export function isWorkdayInLocalTz(date: Date, days: Workday[]): boolean {
  return days.includes(date.getDay() as Workday);
}
```

---

## 9) Behavior Summary — Employee‑side changes

You generally don't need to write new employee-facing code, but be aware of these visible shifts in **values** (not shapes):

| Scenario | Before this release | After this release |
|---|---|---|
| User has no shift, weekend | `attendanceStatus = 'off_day'` (already) | unchanged |
| User has Mon–Fri shift, Saturday with no check‑in | `attendanceStatus = 'absent'` ⚠ | `'off_day'` ✓ |
| User has Mon–Fri shift, Saturday checked in voluntarily | `'present'` but late detection might fire | `'present'`, late detection **suppressed** (non-workday) |
| User has no specific shift, but org now has a default | unchanged for them | suddenly tracked: late, overtime, expected hours, score confidence all kick in |
| Daily report `scoreConfidence` on a non‑workday | sometimes "high" (misleading) | `'n/a'` |
| Email digest "you were absent" | could appear on weekends | now suppressed on non-workdays |

**FE action checklist for employee pages:**

- [ ] Confirm your status-color map handles `off_day` (gray, label "Off day"). Most likely already does.
- [ ] Confirm your "confidence" badge accepts `'n/a'` (label like "N/A — non-working day").
- [ ] No code changes required to forms or actions; this is purely a server-side fairness improvement.

---

## 10) Behavior Summary — Admin‑side changes

| Page | What changes | API used |
|---|---|---|
| Org Settings → Work Schedule | Save button now reads/writes the org default shift | `GET / PATCH or POST + PUT /v1/time/shifts/default` |
| Policy Management → Shifts | Show `workdays` per row + banner with current default + "Set as default" action | `GET /v1/time/shifts/default`, `PUT /v1/time/shifts/default`, `GET /v1/time/shifts` |
| Policy Management → Shift Assignments | New "Org Default / Team / Personal" badge | `GET /v1/time/shift-assignments` (rows now have `scope`) |
| Admin → Audit Logs | New action types in the filter | `GET /v1/admin/audit-logs?action=set_default_shift` |
| Reports & Export | More days will show as `Off` instead of `Absent` for previously unassigned users | unchanged endpoints |

---

## 11) Validation Rules — UI side

Mirror the backend rules so users get instant feedback rather than 400s.

| Field | Rule |
|---|---|
| `startTime`, `endTime` | required, exactly `HH:mm`, 24-hour, `00:00`–`23:59` |
| `timezone` | optional; if provided, must be a valid IANA TZ (use `Intl.supportedValuesOf('timeZone')`) |
| `expectedHours` | optional; ≥ 0; sane upper bound 24 |
| `gracePeriodMins` | optional; integer ≥ 0; sane upper bound 240 (4h) |
| `workdays` | optional; array of unique ints in 0..6; max 7 items |
| `name` | required for create; max 120 chars |
| `shiftId` (PUT default) | required; must be a valid UUID; backend will return 404 if it points to a deleted/inactive shift |

---

## 12) Error Handling

```typescript
async function setDefault(shiftId: string) {
  try {
    await orgDefaultShiftApi.set(shiftId);
    toast.success('Org default shift updated.');
  } catch (e: any) {
    const code = e?.response?.data?.code;
    const status = e?.response?.status;
    if (status === 404 || code === 'NOT_FOUND') {
      toast.error('That shift no longer exists. Refresh and try again.');
    } else if (status === 403) {
      toast.error('You need Org Admin permission to change the default shift.');
    } else if (status === 400) {
      toast.error('Please pick a valid shift.');
    } else {
      toast.error('Could not update the org default shift. Please retry.');
    }
  }
}
```

---

## 13) Test Checklist (FE smoke)

When you implement the wiring, walk through this list:

- [ ] `GET /v1/time/shifts/default` on a fresh org returns `hasDefault: false` and your banner renders the "Set Default" CTA.
- [ ] Creating a shift via the FE with `workdays: [0,1,2,3,4]` → row label shows `Sun–Thu`.
- [ ] Promoting that shift via `PUT /v1/time/shifts/default` → banner re-fetches and shows it.
- [ ] Calling `PUT` again with a different `shiftId` → previous default is replaced (verify by polling `GET` again — only one row in `GET /shift-assignments` has `scope: 'org_default'` and is `isActive: true`).
- [ ] `DELETE /v1/time/shifts/default` → confirm modal appears; on confirm, banner returns to the empty-state CTA.
- [ ] Promoting a shift with an invalid id → toast shows "shift no longer exists".
- [ ] Logged in as `MANAGER`: GET works, PUT/DELETE return 403 → button is disabled with a tooltip explaining role requirement.
- [ ] Audit logs page filtered by `action=set_default_shift` shows the entry with `oldValues` / `newValues` diff.
- [ ] Employee `My Reports` page on a Saturday for a Mon–Fri shift shows `Off day` (not `Absent`).
- [ ] Daily summary email a Mon–Fri user receives on Saturday does NOT include "you were absent" copy.

---

## 14) FAQ

**Q: Can a manager set the org default?**
No. Read is allowed for `MANAGER`+`ORG_ADMIN`; write is `ORG_ADMIN` only. Reflect this in the UI by hiding/disabling the buttons for managers.

**Q: What if our org's working week is Sun–Thu (Egypt, Saudi, etc.)?**
Set `workdays` to `[0,1,2,3,4]`. Friday and Saturday automatically become off-days. Late detection, overtime, and expected hours all skip those days.

**Q: We already have a "Work Schedule" page in Org Settings. Do we throw it away?**
**No, the opposite — keep it and wire it to these endpoints.** It's the most user-friendly place for the org default. The pseudocode in §6 shows exactly how.

**Q: What happens to existing users with a personal/team shift after we set a default?**
Nothing. The resolver still gives personal/team shifts priority (rank 3 / 2). The default only applies to users with **no** personal/team assignment.

**Q: Can a single user opt out of the org default?**
Yes — give them an explicit shift assignment (`POST /v1/time/shift-assignments` with `targetUserId`). Their personal assignment will outrank the default.

**Q: We deleted the shift currently used as the default. What happens?**
Backend cascades the delete: the shift's assignments (including the default) are deactivated automatically. `GET /v1/time/shifts/default` will return `hasDefault: false`. The FE should re-fetch after any shift delete.

**Q: Is `workdays` returned for every shift, or only the default?**
Every shift. Each shift has its own `workdays` (column default `[1,2,3,4,5]`). Personal/team shifts use this same field independently of the default.

---

## 15) References

- Backend OpenAPI: `OrgDefaultShiftResponseDto`, `ShiftDataDto`, `ShiftAssignmentDataDto` are defined in `apps/gateway/src/controllers/time/dto/responses.dto.ts`.
- Postman: requests **Get / Set / Clear Org Default Shift** under the *Time* folder of `docs/postman/rwptms-backend.postman_collection.json`.
- DB column: `shifts.workdays SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5}'` (migration `ShiftWorkdays1741000000000`).
- Resolver source of truth: `apps/time-svc/src/services/workforce-policy.service.ts` → `resolveShiftForDate`, `pickBestScoped`, `buildShiftWindow`.
- Audit handler: `apps/admin-svc/src/admin-svc.controller.ts` → `handleAuditLog` (extended to accept rich payloads).

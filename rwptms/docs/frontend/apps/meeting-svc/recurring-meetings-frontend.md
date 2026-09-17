# Recurring Meetings — Frontend Handoff

**Audience:** Customer portal / meetings UI engineers  
**Backend status:** Shipped in `meeting-svc` + gateway  
**API reference:** [30-meetings.md](../../api/30-meetings.md)  
**General meetings guide:** [31-meetings-frontend-integration.md](../../api/31-meetings-frontend-integration.md)

---

## 1. Product summary

Hosts can create a **recurring meeting series** when scheduling. Invitees receive **one fixed join link** that works for every occurrence. Reminder emails fire ~15 minutes before **each** occurrence.

| Concept | Meaning for UI |
|---------|----------------|
| Series | The recurring meeting as a whole (shared link, rule, passcode) |
| Occurrence | One concrete session (own start/end, LiveKit room, status) |
| Fixed join link | Same `joinUrl` forever; backend picks the live/next occurrence |
| Scope | When editing/cancelling: **this** occurrence vs **entire series** |

One-off meetings are unchanged: omit `recurrence` on create.

---

## 2. What to build (checklist)

| # | Screen / flow | Required work |
|---|----------------|---------------|
| 1 | Create meeting | Recurrence section (frequency, interval, weekdays, end condition) |
| 2 | Create success | Emphasize fixed join link; show recurrence summary |
| 3 | Meetings list | Badge “Recurring”; show this occurrence’s date/time |
| 4 | Meeting detail / lobby | Show series info; copy **series** join link |
| 5 | Edit meeting | Ask host: **This occurrence** vs **Entire series** |
| 6 | Cancel meeting | Same scope choice |
| 7 | Guest join (`/meet/join/:token`) | Handle `isRecurring` + resolved occurrence times from preview |
| 8 | Types / API client | Extend Meeting model with recurrence fields |

Entitlement: still `collab.meetings` — no new feature flag.

---

## 3. TypeScript contracts

```ts
type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly';
type RecurrenceWeekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';
type MeetingUpdateScope = 'this' | 'series';

interface MeetingRecurrence {
  frequency: RecurrenceFrequency;
  interval?: number;                 // default 1, range 1–30
  byWeekday?: RecurrenceWeekday[];   // weekly only
  until?: string;                    // YYYY-MM-DD
  count?: number;                    // 2–52
}

interface Meeting {
  id: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  joinToken: string | null;
  joinUrl: string | null;
  passcodeEnabled: boolean;
  passcode: string | null;           // only on create / regenerate
  reminderEmail15MinBefore: boolean;
  // NEW
  isRecurring: boolean;
  seriesId: string | null;
  occurrenceIndex: number | null;    // 0 = first / series anchor
  recurrence: MeetingRecurrence | null;
  // ...existing fields
}

interface CreateMeetingBody {
  title: string;
  startsAt: string;
  endsAt: string;
  timezone?: string;
  passcodeEnabled?: boolean;
  reminderEmail15MinBefore?: boolean;
  participantUserIds?: string[];
  externalEmails?: string[];
  recurrence?: MeetingRecurrence;    // omit for one-off
}

interface UpdateMeetingBody {
  title?: string;
  description?: string | null;
  startsAt?: string;
  endsAt?: string;
  timezone?: string;
  passcodeEnabled?: boolean;
  reminderEmail15MinBefore?: boolean;
  scope?: MeetingUpdateScope;        // series default when isRecurring
}
```

---

## 4. Create meeting UI

### 4.1 Layout suggestion

Keep existing fields, then add a **Repeat** block below date/time:

```
┌─ Schedule ─────────────────────────────────────┐
│  Start date/time     End date/time     Timezone │
├─ Repeat ───────────────────────────────────────┤
│  [ Does not repeat ▼ ]                          │
│     Does not repeat                             │
│     Daily                                       │
│     Weekly                                      │
│     Monthly                                     │
│                                                 │
│  (if Weekly)                                    │
│  Every [ 1 ] week(s)                            │
│  [Mon] [Tue] [Wed] [Thu] [Fri] [Sat] [Sun]      │
│                                                 │
│  Ends                                           │
│  ( ) On date   [ 2026-12-31 ]                   │
│  ( ) After     [ 12 ] occurrences               │
├─ Options ──────────────────────────────────────┤
│  ☑ Require passcode                             │
│  ☑ Email reminder 15 min before each meeting    │
└─────────────────────────────────────────────────┘
```

### 4.2 Validation (client-side, mirror API)

| Rule | UX |
|------|-----|
| If repeating, require `until` **or** `count` | Inline error under “Ends” |
| `count` between 2 and 52 | Cap stepper / show hint |
| `until` within 90 days of first start | Date picker max |
| `byWeekday` only when frequency is `weekly` | Hide weekdays otherwise |
| `interval` 1–30 | Number input |
| `endsAt` after `startsAt` | Existing validation |

Helper copy when repeating is on:

> Guests get one join link that works for every occurrence. Reminders are sent before each meeting.

### 4.3 API call

```http
POST /v1/meetings
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "title": "Weekly standup",
  "startsAt": "2026-06-20T10:00:00.000Z",
  "endsAt": "2026-06-20T10:30:00.000Z",
  "timezone": "Africa/Cairo",
  "passcodeEnabled": true,
  "reminderEmail15MinBefore": true,
  "participantUserIds": ["…"],
  "externalEmails": ["guest@acme.com"],
  "recurrence": {
    "frequency": "weekly",
    "interval": 1,
    "byWeekday": ["MO", "WE", "FR"],
    "until": "2026-12-31"
  }
}
```

Omit `recurrence` entirely for one-off meetings (do not send `null` unless your client already does for other optional objects — preferred: omit key).

### 4.4 After create

1. If `passcode` is present → one-time banner / modal (unchanged).
2. If `isRecurring === true`:
   - Title the success state: **Recurring meeting created**
   - Show human summary, e.g. `Weekly on Mon, Wed, Fri · until Dec 31, 2026`
   - **Copy join link** — label it clearly: “Series join link (works every time)”
3. Navigate to `/meetings/{id}` (this is the first occurrence / series anchor).

---

## 5. Meetings list

`GET /v1/meetings?filter=upcoming|past` returns **occurrences** (not one row per series). Each row has its own `startsAt` / `status`.

**Recommended row UI**

| Element | Source |
|---------|--------|
| Title | `title` |
| When | format `startsAt` in `timezone` |
| Status chip | `status` |
| Recurring badge | show when `isRecurring` |
| Join | → `/meetings/{id}` for **this** occurrence |

Do **not** invent a separate “series home” route unless product asks later. Detail of any occurrence is enough; `joinUrl` is always the series link.

Optional subtitle: `Repeats weekly` when `isRecurring`.

---

## 6. Detail / lobby

### 6.1 Series metadata

When `isRecurring`:

- Show recurrence summary (from `recurrence` — also present on child occurrences).
- **Copy link** always uses `joinUrl` (series token). Same URL for every occurrence.
- Passcode regenerate still host-only; backend applies across the series.

### 6.2 Join (authenticated)

```http
POST /v1/meetings/:id/join
```

Use the **occurrence id** from the list/detail route (`:id`). That joins that session’s LiveKit room.

Guest flow keeps using the series token:

```http
GET  /v1/public/meetings/:joinToken
POST /v1/public/meetings/:joinToken/join
```

Preview may include:

| Field | Use |
|-------|-----|
| `startsAt` / `endsAt` | Resolved next/live occurrence times |
| `status` | Of that occurrence |
| `isRecurring` | Show “Recurring meeting” on guest lobby |
| `meetingId` | Optional; after join, response also returns `meetingId` |
| `seriesId` | Optional display |

Guest lobby copy example:

> Next session: **Mon 20 Jun · 10:00–10:30** (Africa/Cairo)  
> This link works for every occurrence.

Handle existing errors: `TOO_EARLY`, `MEETING_ENDED`, `INVALID_PASSCODE`, `ROOM_FULL`.

---

## 7. Edit & cancel (scope dialogs)

### 7.1 When to ask

If `meeting.isRecurring === true` and the user is host, **before** save/cancel show:

```
┌──────────────────────────────────────────┐
│  Apply changes to                        │
│                                          │
│  ( ) This occurrence only                │
│  (•) Entire series                       │
│                                          │
│            [ Cancel ]  [ Confirm ]       │
└──────────────────────────────────────────┘
```

Defaults (match backend):

| Action | Default scope |
|--------|----------------|
| Edit title / description / passcode / reminder | `series` |
| Reschedule times for one session | Prefer prompting; send `this` if user picks occurrence-only |
| Cancel | `this` (safer) — still offer “Entire series” |

### 7.2 Update

```http
PATCH /v1/meetings/:id
```

```json
{
  "title": "Weekly standup (updated)",
  "reminderEmail15MinBefore": true,
  "scope": "series"
}
```

Occurrence-only reschedule:

```json
{
  "startsAt": "2026-06-21T14:00:00.000Z",
  "endsAt": "2026-06-21T14:30:00.000Z",
  "scope": "this"
}
```

### 7.3 Cancel

```http
DELETE /v1/meetings/:id?scope=this
DELETE /v1/meetings/:id?scope=series
```

Confirm copy:

- **This occurrence:** “Cancel only this meeting on {date}? Future meetings stay scheduled.”
- **Entire series:** “Cancel all upcoming meetings in this series? The join link will stop working.”

---

## 8. Invitees & reminders

| Behavior | Frontend note |
|----------|----------------|
| Invite on create / `POST …/participants` | One invitation email with fixed `joinUrl` + recurring `.ics` |
| Adding participants mid-series | Backend fans out to scheduled/live occurrences; UI can stay “Invite to this meeting” |
| Reminder toggle | Label: “Email reminder 15 minutes before **each** meeting” |
| Reminder delivery | No FE work — backend cron per occurrence |

---

## 9. Human-readable recurrence helpers

Suggested formatter for list/detail/success:

```ts
function formatRecurrence(r: MeetingRecurrence, timezone: string): string {
  const every =
    (r.interval ?? 1) === 1
      ? r.frequency
      : `every ${r.interval} ${r.frequency.replace(/ly$/, '')}s`;

  const days =
    r.frequency === 'weekly' && r.byWeekday?.length
      ? ` on ${r.byWeekday.join(', ')}`
      : '';

  const end = r.until
    ? ` until ${r.until}`
    : r.count
      ? ` · ${r.count} occurrences`
      : '';

  return `${capitalize(every)}${days}${end}`;
}
// e.g. "Weekly on MO, WE, FR until 2026-12-31"
```

Map `MO`…`SU` to locale weekday names for polish.

---

## 10. Error handling

| Code / case | Suggested UI |
|-------------|--------------|
| Validation (`until`/`count` missing) | Highlight Ends section |
| `until` too far (> 90 days) | “End date must be within 90 days of the first meeting” |
| `count` out of range | “Choose between 2 and 52 occurrences” |
| `FEATURE_LIMIT_REACHED` | Existing quota upgrade CTA |
| Guest `TOO_EARLY` | “Opens 15 minutes before start” + show `startsAt` |
| Guest series ended | “No upcoming sessions for this series” |

---

## 11. QA checklist

- [ ] Create one-off meeting still works with no `recurrence` field
- [ ] Create weekly Mon/Wed/Fri with `until`; success shows series link
- [ ] Create daily with `count: 10`
- [ ] Copy `joinUrl` from first occurrence and from a later list row — **same URL**
- [ ] Guest preview shows next occurrence time; join within window succeeds
- [ ] Reminder toggle copy mentions each occurrence
- [ ] Edit series title with `scope=series` updates later rows’ titles after refresh
- [ ] Reschedule one occurrence with `scope=this`; other dates unchanged
- [ ] Cancel one occurrence; series link still works for remaining
- [ ] Cancel entire series; guest join fails appropriately
- [ ] Passcode regenerate once; guest can use new code on next occurrence
- [ ] Mobile: recurrence controls usable; weekday chips wrap cleanly

---

## 12. Out of scope (do not build yet)

- Editing recurrence rule after create (change weekly → monthly)
- “This and all future” third scope
- Dedicated series calendar view / collapse occurrences into one list row
- Sharing one whiteboard/recording across the whole series

---

## 13. Related docs

| Doc | Role |
|-----|------|
| [30-meetings.md](../../api/30-meetings.md) | HTTP API |
| [31-meetings-frontend-integration.md](../../api/31-meetings-frontend-integration.md) | Full meetings FE guide |
| [meeting-room-collab-ui.md](./meeting-room-collab-ui.md) | In-room collab UI |
| Swagger | `GET /api/docs` → **Meetings** |

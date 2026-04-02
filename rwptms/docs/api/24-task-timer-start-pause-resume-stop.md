# Task timer — start, pause, resume, stop (end)

This document describes how to run the **per-task work timer** (distinct from the **work session** check-in / check-out clock). All routes live under the **Time** API: base path **`/v1/time`**. **Auth:** `Authorization: Bearer <access_token>`.

For task CRUD and Kanban, see [Tasks API](./04-tasks.md). For work-session check-in/out, see [Time API](./05-time.md) and [Work Session portal](./14-work-session-portal.md).

---

## What the task timer is

- A **task session** records time spent on a single task while the user’s **work session** is active (checked in).
- Stored server-side as `TaskSession`: `status` is `active` \| `paused` \| `ended`; includes `startedAt`, `pausedAt`, `endedAt`, `durationSecs`, `accumulatedSecs`, optional `notes`.

### `durationSecs` vs `accumulatedSecs` (one stint / one row)

These fields apply to **this task session row only** (one stint: from **start** until **stop**, including pause/resume cycles inside that stint).

| Field | Meaning |
|-------|---------|
| **`accumulatedSecs`** | Seconds already **locked in** from earlier **segments** in this stint. Each **pause** adds the current active segment `(now − startedAt)` into `accumulatedSecs`. After **resume**, `startedAt` moves forward for the next segment. |
| **`durationSecs`** | Set when the stint **ends** (`stop`). Total time for this row = **`accumulatedSecs` + current active segment** (or, when ending from **paused**, equals **`accumulatedSecs`** only — the last segment was already folded in at pause). |

**Stop → start again on the same task** creates a **new** `TaskSession` row. Each row has its own `durationSecs`. **Total time on that task for the day** = sum of all ended rows’ `durationSecs` for that `taskId` (see timeline, or the cumulative fields below).

### Cumulative fields (across stints today)

Responses may include:

- **`taskTotalDurationSecsPriorToday`** — on **start** only: sum of **`duration_secs`** of all **ended** task sessions for this user + task + **work-session calendar day** *before* this new stint (so you can show “already logged today: X s” when starting again).
- **`taskTotalDurationSecsToday`** — on **stop** only: sum of **`duration_secs`** of all **ended** task sessions for this user + task + that day, **including** the stint you just stopped.

Day boundaries use the same UTC day window as the work session’s `date` for aggregation.

---

## Prerequisite: active work session

**You must have a work session in `active` status** for today (UTC): checked in via `POST /v1/time/checkin`, and **not** on a break (while on break the work session is typically `on_break`, which does **not** satisfy the timer’s lookup). If you are on break, end the break first (`POST /v1/time/break/end`), then start the task timer.

If there is no qualifying work session, **`POST /v1/time/task/:taskId/start`** fails with:

- **400** — body shape `{ code: 'VALIDATION_ERROR', message: 'Work session must be active ... Check in first.' }`

---

## Endpoints (two styles each)

The gateway exposes **path-parameter** routes and **body-parameter** aliases (`task-timer/*`). Use whichever fits your client.

| Action | Path style A (task id in URL) | Path style B (task id in body) |
|--------|-------------------------------|--------------------------------|
| **Start** | `POST /v1/time/task/:taskId/start` | `POST /v1/time/task-timer/start` |
| **Pause** | `POST /v1/time/task/:taskId/pause` | `POST /v1/time/task-timer/pause` |
| **Resume** | `POST /v1/time/task/:taskId/resume` | `POST /v1/time/task-timer/resume` |
| **Stop (end)** | `POST /v1/time/task/:taskId/stop` | `POST /v1/time/task-timer/stop` |

**Request bodies**

- **Start (path):** optional JSON `{ "notes": "..." }` or `{}`.
- **Start (body):** `{ "taskId": "<uuid>", "notes": "..." }` — `taskId` required.
- **Pause / Resume (body):** `{ "taskId": "<uuid>" }` — `taskId` required.
- **Stop (path):** optional `{ "notes": "..." }`.
- **Stop (body):** `{ "taskId": "<uuid>", "notes": "..." }` — `taskId` can be omitted only on the body variant in some flows; prefer always sending `taskId` for clarity.

**Success response:** `IApiResponse<TaskSession>` (plus optional cumulative fields above on start/stop) — the updated or created task session row.

---

## Behavior (server rules)

### Start (`.../start`)

1. Ensures an **active work session** exists for today (UTC date); otherwise returns `VALIDATION_ERROR` (see above).
2. If the user already has **another** task session in **`active`** status, the server **auto-pauses** that session (adds elapsed time to `accumulatedSecs`) before starting the new task’s timer.
3. Creates a new `TaskSession` with `status: 'active'`.

### Pause (`.../pause`)

- Finds the **active** task session for this **user + taskId**.
- If none: **`NOT_FOUND`** — `No active task session`.
- Sets `status: 'paused'`, records `pausedAt`, adds the current segment to `accumulatedSecs`.

### Resume (`.../resume`)

- Finds a **paused** task session for this **user + taskId**.
- If none: **`NOT_FOUND`** — `No paused task session`.
- Sets `status: 'active'`, clears `pausedAt`, sets `startedAt` to now (new segment).

### Stop / end (`.../stop`)

- Ends the task session for this task (from **active** or **paused**).
- Computes `durationSecs`, sets `status: 'ended'`, `endedAt`.
- Optional `notes` on stop can update the session’s `notes` when provided and non-empty.
- If neither active nor paused exists for that task: **`NOT_FOUND`** — `No active or paused task session`.

---

## Suggested UI flow

1. User checks in → work session active.
2. User picks a task → **Start** timer.
3. User needs a break from that task → **Pause** (timer paused, task session `paused`).
4. User continues same task → **Resume**.
5. User finishes work on that task → **Stop** (timer ended; show total time from response).

Switching to **another** task without explicitly pausing: **Start** on the new task — the server pauses the previous active task session automatically.

---

## Reading task timer status (same idea as “session” for the day)

There is **no** separate `GET /v1/tasks/.../timer` on the Tasks API. **Timer state lives in the Time service.** To show “which tasks were started / paused / ended today” on **any** page (My Tasks, Work Session, header widget), use the **timeline** aggregate — the same pattern as the Work Session screen.

### Canonical endpoint: `GET /v1/time/timeline`

**Auth:** Bearer. **Query (provide one approach):**

| Query | Purpose |
|-------|---------|
| `date=YYYY-MM-DD` | Resolve **today’s** work session for the current user (in `timezone`) and return **work session + breaks + all task sessions** that overlap that day. |
| `timezone` | IANA zone (e.g. `Asia/Dubai`). Used with `date` for day boundaries. Default `UTC`. |
| `workSessionId=<uuid>` | Timeline for that specific work session (if you already have the id from `GET /v1/time/sessions`). |

**Response shape:** `IApiResponse<{ workSession: WorkSession; items: TimelineItem[] }>`

Each `items[]` entry has:

- `type`: `'work_session'` \| `'break'` \| `'task_session'`
- `start`, optional `end`
- `data`: full row — for `task_session`, **`data` is a `TaskSession`** with `taskId`, `status` (`active` \| `paused` \| `ended`), `startedAt`, `pausedAt`, `endedAt`, `durationSecs`, `accumulatedSecs`, etc.

**Example — today’s task timers (poll every ~30s like sessions):**

```http
GET /v1/time/timeline?date=2026-04-01&timezone=Asia/Dubai
Authorization: Bearer <access_token>
```

**Deriving UI state from `items`:**

- **All task segments for the day:** filter `items` where `type === 'task_session'`.
- **“Currently running” timer:** among those, rows with `data.status === 'active'` (clock running) or `data.status === 'paused'` (paused but not ended). At most one should be `active` per user in normal operation; after **start** on another task, the previous one is auto-paused.
- **Finished blocks:** `data.status === 'ended'` (and `endedAt` set).

Join to task titles if needed: take `data.taskId` and load from **`GET /v1/tasks/:id`** or your tasks list cache.

### `GET /v1/time/sessions` vs timeline

- **`GET /v1/time/sessions`** — lists **work sessions** (check-in/out), not per-task timer rows.
- **`GET /v1/time/timeline`** — **includes** task sessions as `type: 'task_session'` inside `items`. Use this when you need timer status.

### Design note (professional API shape)

- **Recommended:** Keep **writes** on small commands (`.../start`, `.../pause`, `.../resume`, `.../stop`) and **one read model** for the day: **`GET /v1/time/timeline`**. That matches how the portal treats work session + breaks + task segments as one timeline.
- **Embedding task timers inside** `GET /v1/time/sessions` would duplicate timeline data and mix concerns; avoid unless you add a dedicated field with a clear contract.
- **Optional future enhancement:** a narrow `GET /v1/time/task-sessions?date=&timezone=` returning only `TaskSession[]` (lighter than full timeline). *Not implemented today* — use timeline until such an endpoint exists.

---

## Realtime / events (optional)

The time service emits events such as `time.task_timer_started` and `time.task_session_ended` (used for dashboards/notifications). Clients can still rely on polling `GET /v1/time/timeline` or session lists if needed.

---

## Related docs

- [Time API](./05-time.md) — full endpoint list  
- [Tasks API](./04-tasks.md) — task entities and board  
- [Work Session portal](./14-work-session-portal.md) — check-in before task timer  

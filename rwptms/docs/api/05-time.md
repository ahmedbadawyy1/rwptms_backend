# Time API — Request & Response Models

Base path: **`/v1/time`**. **Auth:** Bearer required.

**Portal (Work Session page):** see [Work Session portal](./14-work-session-portal.md) for how the UI uses these endpoints together.

**Task timer (per-task start / pause / resume / stop):** see [Task timer](./24-task-timer-start-pause-resume-stop.md).

---

## POST /v1/time/checkin

**Request body:** none or `{}`.

**Response:** `IApiResponse<WorkSession>`  
e.g. `{ id, userId, date, checkInAt, checkOutAt, totalBreakMinutes, status, ... }`

**Error:** 409 ACTIVE_SESSION_EXISTS if already checked in today.

---

## POST /v1/time/checkout

**Request body:** none.

**Response:** `IApiResponse<WorkSession>`

---

## POST /v1/time/break/start

**Request body:** `StartBreakRequest`

```ts
{ breakType: BreakType }  // required
```

**Break types** (`breakType` must be one of):

| Value         | Description              |
|---------------|--------------------------|
| `short_break` | Short rest (e.g. 5–15 min) |
| `lunch_break` | Lunch / meal break       |
| `other`       | Other (custom)           |

**Example:**

```json
{ "breakType": "lunch_break" }
```

**Response:** `IApiResponse<{ session: WorkSession; break: WorkSessionBreak }>` — current session and the started break.

---

## POST /v1/time/break/end

**Request body:** none.

**Response:** `IApiResponse<{ session: WorkSession; break: WorkSessionBreak }>` — updated work session and the ended break.

---

## POST /v1/time/task/:taskId/start

**Request body:** optional `{ notes?: string }`.

**Response:** `IApiResponse<TaskSession>`

Full behavior, aliases (`/task-timer/start`), and prerequisites: [Task timer](./24-task-timer-start-pause-resume-stop.md).

---

## POST /v1/time/task/:taskId/pause

**Request body:** none.

**Response:** `IApiResponse<TaskSession>`

---

## POST /v1/time/task/:taskId/resume

**Request body:** none.

**Response:** `IApiResponse<TaskSession>`

---

## POST /v1/time/task/:taskId/stop

**Request body:** optional `{ notes?: string }`.

**Response:** `IApiResponse<TaskSession>`

---

## GET /v1/time/summary/today

**Query:** `timezone?` (default: UTC)

**Response:** `IApiResponse<TodaySummary>` — aggregated totals for today:

| Field               | Type   | Description                         |
|---------------------|--------|-------------------------------------|
| `totalHours`        | number | Total work hours today              |
| `totalSecs`         | number | Total seconds                       |
| `activeHours`       | number | Active (productive) hours           |
| `activeSecs`        | number | Active seconds                      |
| `idleHours`         | number | Idle seconds                        |
| `idleSecs`          | number | Idle seconds                        |
| `productivityPct`   | number | Productivity % (active / (active + idle)) or null |
| `sessionCount`      | number | Number of sessions today            |
| `completedSessionCount` | number | Completed sessions count      |

---

## GET /v1/time/breaks

**Query:** `date?`, `startDate?`, `endDate?`, `page?`, `limit?`

| Param      | Type   | Description |
|------------|--------|-------------|
| `date`     | string | YYYY-MM-DD — breaks for a single day |
| `startDate`| string | YYYY-MM-DD — filter from date |
| `endDate`  | string | YYYY-MM-DD — filter to date |
| `page`     | number | Default 1 |
| `limit`    | number | Default 50, max 100 |

**Response:** `IApiResponse<WorkSessionBreak[]>` with `meta: { total, page, limit, totalPages, hasNext, hasPrev }`  
Each break includes `date` (work session date).

---

## GET /v1/time/session/validate

Lightweight “am I checked in?” endpoint for the current user.

**Response:** `IApiResponse<{ active: boolean; sessionId: string | null; userId: string; orgId?: string }>`

If `active` is `true`, the user currently has an open session (server uses “today” internally).

---

## GET /v1/time/timeline

**Query:** provide **one** of:

| Param | Description |
|-------|-------------|
| `workSessionId` | UUID of the work session. |
| `date` | `YYYY-MM-DD` — uses the **most recent** work session for that calendar date for the current user (same `date` column as sessions). |

**Response:** `IApiResponse<{ workSession; items: Array<{ type: 'work_session' \| 'break' \| 'task_session'; start; end?; data }> }>` — sorted by `start`. Portal types may map this to `sessions` / `breaks` / `taskSessions` by splitting `items` on `type`.

**Task timer status (active / paused / ended):** read `items` where `type === 'task_session'`; see [Task timer](./24-task-timer-start-pause-resume-stop.md#reading-task-timer-status-same-idea-as-session-for-the-day).

---

## GET /v1/time/sessions

**Query:** `startDate`, `endDate`, `userId?`, `page?`, `limit?`

| Param      | Type   | Description |
|------------|--------|-------------|
| `startDate` | string | YYYY-MM-DD, filter from date |
| `endDate`   | string | YYYY-MM-DD, filter to date |
| `page`      | number | Default 1 |
| `limit`     | number | Default 20, max 100. When both startDate and endDate are provided, minimum 20 is used so day/week views return all sessions. |

**Response:** `IApiResponse<WorkSession[]>` with `meta: { total, page, limit, totalPages, hasNext, hasPrev }`  
Each session includes `breaks` for full history. Sessions are ordered by date DESC, then checkedInAt DESC (most recent first). Multiple check-in/check-out cycles in a day appear as separate sessions.

---

## PATCH /v1/time/sessions/correct

**Request body:** `CorrectSessionRequest`

```ts
{
  sessionId: string;
  checkIn?: string;   // ISO datetime
  checkOut?: string;  // ISO datetime
}
```

**Response:** `IApiResponse<WorkSession>`

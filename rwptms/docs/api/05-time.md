# Time API — Request & Response Models

Base path: **`/v1/time`**. **Auth:** Bearer required.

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
{ reason?: string }
```

**Response:** `IApiResponse<WorkSessionBreak>`

---

## POST /v1/time/break/end

**Request body:** none.

**Response:** `IApiResponse<WorkSessionBreak>`

---

## POST /v1/time/task/:taskId/start

**Request body:** none.

**Response:** `IApiResponse<TaskSession>`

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

**Request body:** none.

**Response:** `IApiResponse<TaskSession>`

---

## GET /v1/time/timeline

**Query:** `date` (required, YYYY-MM-DD), `userId?`

**Response:** `IApiResponse<{ sessions: WorkSession[]; taskSessions: TaskSession[]; breaks: WorkSessionBreak[] }>`

---

## GET /v1/time/sessions

**Query:** `startDate`, `endDate`, `userId?`, `page?`, `limit?`

**Response:** `IApiResponse<WorkSession[]>` with `meta`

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

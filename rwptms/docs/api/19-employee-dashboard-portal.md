# Employee dashboard — API contract (portal)

This document matches the **employee home / dashboard** screen: one call for **today’s productivity + 7-day series**, plus how to wire **tasks**, **deadlines**, and **notifications** with the **current gateway** (`/v1` prefix). Paths are relative to **`VITE_API_BASE_URL`** (e.g. `http://localhost:3000/v1`). **Auth:** `Authorization: Bearer <access_token>` on every request.

Shared wrappers: [Common types](./00-common-types.md). TypeScript shapes: [frontend-types.ts](./frontend-types.ts) (`EmployeeDashboardSummary`, `WeeklyProductivityPoint`).

---

## 1. Dashboard summary (gauge + last 7 days)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/dashboard/employee` | Single payload: today’s active/idle seconds, productivity %, tasks completed today, and **7-day** productivity series. |

### `GET /v1/dashboard/employee`

**Query**

| Param | Description |
|--------|-------------|
| `timezone` | Optional IANA zone (e.g. `Asia/Dubai`, `America/New_York`). Default: **`UTC`**. Should match **`GET /v1/auth/me`** → `user.timezone` when you want parity with the Work Session / time pages. |

**Response:** `IApiResponse<EmployeeDashboardSummary>`

```ts
interface EmployeeDashboardSummary {
  activeSecondsToday: number;
  idleSecondsToday: number;
  productivityPercentToday: number; // 0–100
  tasksDoneToday: number;             // tasks marked done today (assignee = user, org projects)
  weeklyProductivity: Array<{
    date: string;        // YYYY-MM-DD (calendar day in `timezone`)
    productivity: number; // 0–100; 0 if no active+idle time that day
  }>;
}
```

**`weeklyProductivity`**

- Always **7** points, **oldest → newest** (left → right on an area chart).
- **`date`** is an ISO calendar date string (**YYYY-MM-DD**), not a weekday label. The UI may format it (e.g. `Mon`, `Mar 24`) with `Intl`, Luxon, or `date-fns`.
- **`productivity`** is **active / (active + idle) × 100** from **work sessions** for that calendar day (same idea as daily rollups in time-svc).

**Alignment with other pages**

- **`productivityPercentToday`**, **`activeSecondsToday`**, **`idleSecondsToday`** use the same logic as **`GET /v1/time/summary/today`** when the same **`timezone`** is passed to both.
- The **today** point inside **`weeklyProductivity`** is forced to match **`productivityPercentToday`** so the chart and gauge do not disagree.

**Example**

```http
GET /v1/dashboard/employee?timezone=Asia/Dubai
Authorization: Bearer <access_token>
```

---

## 2. My tasks today (board, timer, create)

Base: **[Tasks API](./04-tasks.md)** — **`/v1/tasks`**.

| Need | Method | Path | Notes |
|------|--------|------|--------|
| List tasks (per project) | GET | `/tasks` | **`projectId` is required.** Filter with `assigneeId=<user uuid>` for “mine”. Optional: `status`, `priority`, `page`, `limit`. There is **no** org-wide “all my tasks in one call” yet: load **[GET /v1/projects](./03-projects.md)** (or assigned projects), then **one list per `projectId`**, or scope the UI to a selected project. |
| Create | POST | `/tasks` | Body: `projectId`, `columnId`, `title`, optional `assigneeId`, `dueDate`, etc. |
| Change status | PATCH | `/tasks/:id/status` | Body: `{ "status": "todo" \| "in_progress" \| "review" \| "done" \| "cancelled" }` |
| Reorder | PATCH | `/tasks/:id/reorder` | See [04-tasks.md](./04-tasks.md) |

**Task timer (time tracking on a task)**

| Method | Path |
|--------|------|
| POST | `/time/task/:taskId/start` |
| POST | `/time/task/:taskId/pause` |
| POST | `/time/task/:taskId/resume` |
| POST | `/time/task/:taskId/stop` |

See [Time API](./05-time.md).

---

## 3. Upcoming deadlines (next 7 days)

The tasks list API does **not** expose `dueDateFrom` / `dueDateTo` on **`GET /v1/tasks`** today. Practical options:

1. For each **project** the user cares about, call **`GET /v1/tasks?projectId=...&assigneeId=<me>`**, then **filter client-side** by `dueDate` in the next 7 days and sort; or  
2. Extend the backend later with due-date query params on `task.list` (not implemented in this repo snapshot).

Resolve **project names** via **`GET /v1/projects`** (or embed project info in a future task DTO).

---

## 4. Recent notifications

See **[Notifications](./09-notifications.md)**. Highlights for the dashboard card:

| Need | Method | Path |
|------|--------|------|
| List (paginated) | GET | `/notifications?page=1&limit=10` |
| Unread only | GET | `/notifications?unreadOnly=true&page=1&limit=10` |
| Unread badge | GET | `/notifications/unread-count` |
| Mark one read | PATCH | `/notifications/:id/read` |
| Mark all read | **POST** | `/notifications/mark-all-read` |
| Dismiss | PATCH | `/notifications/:id/dismiss` |
| Delete | DELETE | `/notifications/:id` |

**Note:** The gateway implements **mark all read** as **`POST /v1/notifications/mark-all-read`**, not `PATCH .../read-all`.

---

## 5. My activity (new self endpoints)

Employees can now fetch their own activity directly (no `userId` in the path):

| Need | Method | Path | Query |
|------|--------|------|-------|
| Today timeline by hour | GET | `/activity/me/today` | `timezone` (optional, IANA zone; default `UTC`) |
| Apps usage breakdown | GET | `/activity/me/apps` | `startDate`, `endDate` (`YYYY-MM-DD`), `timezone` (all optional) |

### `GET /v1/activity/me/today`

**Response:** `IApiResponse<{ byHour: Record<string, ActivityLog[]> }>`

```ts
{
  success: true,
  data: {
    byHour: {
      "2026-04-19T09:00:00.000+02:00": [
        {
          id: string;
          userId: string;
          appName: string;
          windowTitle: string | null;
          activeTabUrl: string | null;
          activityType: "active" | "idle";
          appCategory: "uncategorized" | "productive" | "unproductive" | "neutral";
          startedAt: string;
          endedAt: string | null;
          durationSecs: number | null;
        }
      ]
    }
  },
  request_id?: string
}
```

### `GET /v1/activity/me/apps`

If `startDate` and `endDate` are omitted, backend defaults to **today** in `timezone`.

**Response:** `IApiResponse<Array<{ appName: string; totalSecs: number }>>`

```ts
{
  success: true,
  data: [
    { appName: "Google Chrome", totalSecs: 5400 },
    { appName: "Slack", totalSecs: 1800 }
  ],
  request_id?: string
}
```

---

## 6. Summary for backend / frontend

| Area | Endpoint |
|------|----------|
| Employee dashboard (gauge + 7-day chart + today tasks done) | **`GET /v1/dashboard/employee?timezone=...`** |
| Same “today” numbers as Work Session summary | **`GET /v1/time/summary/today?timezone=...`** (optional cross-check) |
| My activity (hour buckets) | **`GET /v1/activity/me/today?timezone=...`** |
| My app usage (date range) | **`GET /v1/activity/me/apps?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&timezone=...`** |
| Tasks | **`GET/POST/PATCH /v1/tasks`**, **`/v1/time/task/:taskId/...`** |
| Notifications | **`GET/PATCH/POST/DELETE /v1/notifications/...`** |

---

## Related docs

- [Time](./05-time.md) — check-in, summary today, task timers  
- [Tasks](./04-tasks.md) — task CRUD and status  
- [Notifications](./09-notifications.md)  
- [Reports](./08-reports.md) — manager dashboard (`/v1/reports/manager-dashboard`) is **not** for employees  

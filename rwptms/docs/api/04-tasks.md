# Tasks API — Request & Response Models

Base path: **`/v1/tasks`**. **Auth:** Bearer required.

**Task timer (start / pause / resume / stop):** not under `/v1/tasks` — use **`/v1/time/task/...`** — see [Task timer](./24-task-timer-start-pause-resume-stop.md).

---

## GET /v1/tasks

**Query:** `projectId` (required), `assigneeId?`, `status?`, `priority?`, `page?`, `limit?`

**Response:** `IApiResponse<Task[]>` with `meta: IPaginationMeta`

---

## POST /v1/tasks

**Request body:** `CreateTaskRequest`

```ts
{
  projectId: string;
  columnId: string;
  title: string;
  description?: string;
  assigneeId?: string;
  priority?: 'critical' | 'high' | 'medium' | 'low';
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string;
}
```

**Response:** `IApiResponse<Task>`

---

## GET /v1/tasks/:id

**Response:** `IApiResponse<Task>`

---

## GET /v1/tasks/stats

Range-level task KPIs for a user (used by “Report me” task summary).

**Query (required):**
- `startDate`: `YYYY-MM-DD`
- `endDate`: `YYYY-MM-DD`
- `timezone`: IANA timezone string (e.g. `Africa/Cairo`)

**Query (optional):**
- `scope`: currently only `assigned_to` (default)
- `userId`: target user UUID (managers/org admins only)
- `compareToPrevious`: `true|false` (default false)

**Response:** `IApiResponse<TaskStats>`

```ts
type TaskStats = {
  startDate: string;
  endDate: string;
  timezone: string;
  scope: 'assigned_to';
  userId: string;

  tasksStarted: number;    // created in range (calendar days in timezone)
  tasksCompleted: number;  // completed_at in range OR tasks worked-on in range that were completed in range
  tasksOverdue: number;    // overdue as-of “today” (current state)

  estimatedHours: number;  // sum(issue.original_est) over tasks included by work/completion/start union
  actualHours: number;     // sum(worklogs.time_spent) in range
  efficiency: number | null; // estimatedHours / actualHours; null when actualHours<=0

  dataQuality: {
    pctMissingEstimates: number | null;
    pctMissingTimeLogs: number | null;
  };
  dataConfidence: number; // 0..1
  confidenceReasons: string[];

  compareToPrevious?: {
    previousStartDate: string;
    previousEndDate: string;
    tasksCompletedDeltaPct: number | null;
    actualHoursDeltaPct: number | null;
  };
};
```

**Error handling (common):**
- `400`: invalid dates/timezone or unsupported scope
- `403`: requesting another user without manager/org_admin/super_admin role

---

## PATCH /v1/tasks/:id

**Aliases (same body):** `PATCH /v1/tasks/:id/update`, `PUT /v1/tasks/:id`, `PUT /v1/tasks/:id/update` — use if `PATCH /v1/tasks/:id` returns 404 (some stacks mishandle PATCH on a bare UUID path).

**Request body:** `UpdateTaskRequest`

```ts
{
  title?: string;
  description?: string;
  assigneeId?: string | null;
  priority?: TaskPriority;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
  parentTaskId?: string | null;
}
```

**Note:** Moving a task to another column is **not** done with `columnId` on this endpoint — use **`PATCH /v1/tasks/:id/reorder`** with the target `columnId` and `position`.

**Response:** `IApiResponse<Task>`

**Change assignee:** Send only `assigneeId` to reassign; use `assigneeId: null` to unassign.

---

## PATCH /v1/tasks/:id/status

**Request body:** `ChangeStatusRequest`

```ts
{ status: string }  // todo | in_progress | review | done | cancelled
```

**Response:** `IApiResponse<Task>`

---

## Reorder task in column

Change the order of a task **within the same column** (e.g. drag to a different row).

**PATCH** `/v1/tasks/:id/reorder` or **PATCH** `/v1/tasks/:id/position`

**Request body:** (camelCase only)

```ts
{
  columnId: string;   // UUID of the column the task is already in
  position: number;   // New 0-based index in that column (e.g. 0 = first, 1 = second)
}
```

**Example — move task to 3rd position in same column:**
```http
PATCH /v1/tasks/<task-id>/reorder
Content-Type: application/json

{ "columnId": "<current-column-uuid>", "position": 2 }
```

**Response:** `IApiResponse<Task>` — the updated task.

---

## Move task between columns

Move a task **to a different column** (e.g. from “To Do” to “In Progress”). Task status is updated to match the target column’s workflow state.

**PATCH** `/v1/tasks/:id/reorder` or **PATCH** `/v1/tasks/:id/position`

**Request body:** (camelCase only)

```ts
{
  columnId: string;   // UUID of the target column
  position: number;   // 0-based index in the target column (e.g. 0 = top)
}
```

**Example — move task to “In Progress” at top:**
```http
PATCH /v1/tasks/<task-id>/reorder
Content-Type: application/json

{ "columnId": "<in-progress-column-uuid>", "position": 0 }
```

**Response:** `IApiResponse<Task>` — the updated task (including new `columnId`, `position`, and possibly `status`).

---

**Summary:** One endpoint handles both actions. Use the same **columnId** to reorder in place; use a different **columnId** to move between columns.

---

## POST /v1/tasks/:id/comments

**Request body:** `CreateCommentRequest`

```ts
{ content: string }
```

**Response:** `IApiResponse<TaskComment>`

---

## POST /v1/tasks/:id/dependencies

**Request body:** `AddDependencyRequest` — send **either** field (same UUID):

```ts
{ dependsOnTaskId: string }
// or
{ dependsOnId: string }
```

**Response:** `IApiResponse<TaskDependency>`

---

## DELETE /v1/tasks/:id/dependencies/:dependsOnTaskId

**Response:** `IApiResponse<{ deleted: boolean }>`

---

## Attachments (multipart)

**POST /v1/tasks/:id/attachments** — form-data: `file` (file).  
**Response:** `IApiResponse<TaskAttachment>`

**GET /v1/tasks/:id/attachments/:attachmentId/download** — streams file (redirect or blob).

**DELETE /v1/tasks/:id/attachments/:attachmentId** — **Response:** `IApiResponse<{ deleted: boolean }>`

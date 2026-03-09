# Tasks API — Request & Response Models

Base path: **`/v1/tasks`**. **Auth:** Bearer required.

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

## PATCH /v1/tasks/:id

**Request body:** `UpdateTaskRequest`

```ts
{
  title?: string;
  description?: string;
  columnId?: string;
  assigneeId?: string;
  priority?: TaskPriority;
  dueDate?: string;
  estimatedHours?: number;
  tags?: string[];
}
```

**Response:** `IApiResponse<Task>`

---

## PATCH /v1/tasks/:id/status

**Request body:** `ChangeStatusRequest`

```ts
{ status: string }  // todo | in_progress | review | done | cancelled
```

**Response:** `IApiResponse<Task>`

---

## PUT /v1/tasks/reorder

**Request body:** `{ taskId: string; columnId: string; order: number }`

**Response:** `IApiResponse<Task[]>`

---

## POST /v1/tasks/:id/comments

**Request body:** `CreateCommentRequest`

```ts
{ content: string }
```

**Response:** `IApiResponse<TaskComment>`

---

## POST /v1/tasks/:id/dependencies

**Request body:** `AddDependencyRequest`

```ts
{ dependsOnTaskId: string }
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

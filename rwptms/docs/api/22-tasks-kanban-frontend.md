# Tasks & Kanban — frontend integration

Base URL: **`/v1`**. All routes require **`Authorization: Bearer <access_token>`**.

Use this doc with [04-tasks.md](./04-tasks.md) (full task API) and types in [frontend-types.ts](./frontend-types.ts).

---

## Kanban: list tasks for a board

| Method | Path | Query |
|--------|------|--------|
| `GET` | `/v1/tasks` | **`projectId`** (required), `assigneeId`, `status`, `priority`, `page`, `limit` |

Load columns from the project (see project/Kanban APIs) and merge tasks by `columnId` / `position` returned on each task.

---

## Assign or unassign a user

| Method | Path | Body |
|--------|------|------|
| `PATCH` | `/v1/tasks/:taskId` | `UpdateTaskRequest` |
| `PATCH` | `/v1/tasks/:taskId/update` | same (use if bare `PATCH .../tasks/:uuid` returns **404**) |
| `PUT` | `/v1/tasks/:taskId` or `.../update` | same |

**Assign:** `{ "assigneeId": "<user-uuid>" }`  
**Unassign:** send `assigneeId: null` only if the gateway DTO accepts null (otherwise omit or use a dedicated unassign flow when added).

Other fields (`title`, `description`, `priority`, `dueDate`, `estimatedHours`, `tags`, `parentTaskId`) are optional partial updates.

**Do not** send `columnId` on this endpoint — the gateway update DTO does not move columns here.

---

## Reorder within a column or move to another column

One endpoint handles both:

| Method | Path | Body |
|--------|------|------|
| `PATCH` | `/v1/tasks/:taskId/reorder` | `ReorderTaskRequest` |
| `PATCH` | `/v1/tasks/:taskId/position` | same body (alias) |

```json
{
  "columnId": "<target-column-uuid>",
  "position": 0
}
```

- **`position`**: 0-based index in the **target** column after the move (0 = top).
- Same `columnId` as the task’s current column → reorder only.
- Different `columnId` → move between columns; task **status** is derived from the target column in `task-svc`.

Types: use **`position`**, not `order`.

---

## Change status without drag-and-drop (optional)

| Method | Path | Body |
|--------|------|------|
| `PATCH` | `/v1/tasks/:taskId/status` | `{ "status": "todo" \| "in_progress" \| "review" \| "done" \| "cancelled" }` |

---

## Troubleshooting

### `404` / `Cannot PATCH /v1/tasks/.../reorder`

- Ensure the **gateway** app is running (not only `ws-gateway`). REST task routes live on the **HTTP gateway** (default port from `GATEWAY_PORT` / `PORT`, often `3000`).
- **Restart the gateway** after pulling backend changes (`nest start gateway --watch` or your `start:dev` that targets the gateway). If you run from compiled output, run `pnpm run build` / `nest build gateway` so `dist` matches source.
- The gateway registers **`PATCH /v1/tasks/:id/reorder`** and **`PATCH /v1/tasks/:id/position`** as separate handlers (before **`GET/PATCH :id`**). If you still see `Cannot PATCH`, you are almost certainly hitting an old process or a server that is not the Nest gateway.

### `400` on reorder

- Body must include **`columnId`** (UUID) and **`position`** (number). Validation uses `class-validator`; send JSON numbers, not strings.

### Assignee update fails

- Confirm **`task-svc`** is running (gateway forwards over NATS).
- If you get **`404`** with an error **`code`** from the service (not `Cannot PATCH`), the **task id** may be invalid or not visible to the user’s org.

---

## Dependencies

`POST /v1/tasks/:taskId/dependencies` — body must include **`dependsOnTaskId`** *or* **`dependsOnId`** (UUID of the other task). The gateway maps both to `task-svc`.

---

## Related

- [04-tasks.md](./04-tasks.md) — comments, dependencies, attachments, archive.
- OpenAPI: `GET /api/docs-json` when the gateway is running (Swagger UI: `/api/docs`).

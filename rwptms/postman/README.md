# Postman – Task APIs (Spec 6.1)

Import **Task-APIs.postman_collection.json** to test all task endpoints per spec 6.1.

## Base URL

- Default: `http://localhost:3000` (gateway). If your API is under `/api`, set `baseUrl` to `http://localhost:3000/api`.

## Setup

1. **Auth**  
   Run **Auth → Login** with valid `email` and `password`. The response `data.accessToken` is saved to the `accessToken` collection variable. All other requests use Bearer `{{accessToken}}`.

2. **Project & column**  
   Set collection variables:
   - `projectId` — UUID of a project you’re a member of (e.g. from GET project or list).
   - `columnId` — UUID of a column in that project (e.g. from GET project by id → `columns[0].id` or GET kanban).

## Spec 6.1 HTTP Endpoints (all in collection)

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| GET | /v1/tasks | List tasks (filter: projectId, assigneeId, status, priority) | JWT |
| POST | /v1/tasks | Create task in a project column | JWT |
| GET | /v1/tasks/:id | Full task detail (comments, attachments, history) | JWT |
| PUT | /v1/tasks/:id | Update task fields | JWT |
| PATCH | /v1/tasks/:id/status | Change status (state machine) | JWT |
| PATCH | /v1/tasks/:id/position | Reorder within/between columns | JWT |
| DELETE | /v1/tasks/:id | Archive task | **Manager** |
| POST | /v1/tasks/:id/comments | Add comment | JWT |
| PUT | /v1/tasks/:id/comments/:commentId | Edit own comment | JWT |
| DELETE | /v1/tasks/:id/comments/:commentId | Delete comment (own or manager) | JWT |
| POST | /v1/tasks/:id/attachments | Upload file (multipart, key: **file**) | JWT |
| GET | /v1/tasks/:id/attachments/:attachId/download | Download attachment file | JWT |
| DELETE | /v1/tasks/:id/attachments/:attachId | Remove attachment | JWT |
| GET | /v1/tasks/:id/history | Full task change history | JWT |
| POST | /v1/tasks/:id/dependencies | Add dependency (dependsOnId) | JWT |
| DELETE | /v1/tasks/:id/dependencies/:depId | Remove dependency | JWT |

- **Archive** (DELETE /v1/tasks/:id and POST /v1/tasks/:id/archive) requires **Manager** (or Org Admin / Super Admin).
- **State machine (6.2):** todo → in_progress (any) → review (assignee) → done (manager/reviewer); done → in_progress (manager); * → cancelled (manager). Cancelled is terminal.

## Folders

- **Auth** — Login (saves `accessToken`).
- **Tasks** — All 15 requests above. Create task saves `taskId`; Add comment saves `commentId`; Upload attachment saves `attachId`; Add dependency saves `depId` for later requests.
- **Flow (run in order)** — Short sequence: Login → List → Create → Get → Update → Change status → Add comment → Upload attachment → Get history → Remove attachment → Delete comment. Use for a quick full pass (no Archive; Archive requires Manager and is in **Tasks**).

## Variables

- `baseUrl`, `accessToken`, `taskId`, `commentId`, `depId`, `attachId`, `projectId`, `columnId`.

Run **Create task** then **Get task by ID** (and optionally Add comment, Upload attachment, Add dependency) so IDs are set for Update, Delete, Reorder, etc.

# Frontend guide: Projects & tasks (HTTP gateway)

This document describes **gateway** (`/v1`) contracts: **requests**, **responses**, **workflow**, and **which pages suit org admins / managers vs employees**. See also:

- [`PERMISSION_MATRIX.md`](./PERMISSION_MATRIX.md) — capabilities (`issue:create`, `issue:transition`, …)
- [`RPC_ERROR_CONTRACT.md`](./RPC_ERROR_CONTRACT.md) — error shape

**Base URL:** `.../v1`  
**Auth:** `Authorization: Bearer <access_token>`

### Coverage: is “everything” in this doc for the frontend?

| Question | Answer | 
|----------|--------|
| **Are all gateway HTTP routes for projects & tasks documented here?** | **Yes.** Every route registered on `gateway` **`ProjectController`** (`/v1/projects/...`) and **`TaskController`** (`/v1/tasks/...`) is described in **§5–§6** (requests/responses) and **§9** (OpenAPI-style schemas for the two GET-by-id responses). Use the tables below as a checklist. |
| **Does this doc cover every feature in the whole RWPTMS backend?** | **No.** Other areas (auth, org/users, **full** time-tracking, comms, reports, admin, etc.) live in other controllers — only **cross-references** (e.g. §4, §10 in earlier versions) apply here. |
| **Are NATS-only or unfinished HTTP features covered?** | **Listed as gaps** in **§8** (search, worklogs, issue-link CRUD, automation HTTP, `workflowConfig` PATCH). **Sprint/backlog filtering, rank, bulk sprint assign, and sprint stats** are now on HTTP — see **§2.1** and updated **§6**. |

**Gateway route inventory (this doc = complete reference for these paths)**

`ProjectController` (`/v1/projects`):

| Method | Path | Doc |
|--------|------|-----|
| `POST` | `/` | §5.1 |
| `GET` | `/` | §5.2 |
| `POST` | `/sprints/:sprintId/start` | §5.12 |
| `POST` | `/sprints/:sprintId/complete` | §5.12 |
| `GET` | `/:id/sprints` | §5.12 |
| `POST` | `/:id/sprints` | §5.12 |
| `GET` | `/:id/epics` | §5.13 |
| `GET` / `PUT` | `/:id/board` | §5.10 |
| `GET` / `POST` | `/:id/versions` | §5.14 |
| `GET` | `/:id` | §5.3, §9.2 |
| `GET` | `/:id/members` | §5.6 |
| `PATCH` | `/:id` | §5.4 |
| `POST` / `DELETE` | `/:id/archive` and `DELETE /:id` | §5.5 |
| `GET` | `/:id/kanban` | §5.9, §3.4 |
| `PATCH` | `/:id/columns/reorder` | §5.11 |
| `POST` / `PATCH` / `DELETE` | `/:id/columns`, `/:id/columns/:columnId` | §5.11 |
| `POST` / `DELETE` | `/:id/members`, `/:id/members/:memberUserId` | §5.7–§5.8 |

`TaskController` (`/v1/tasks`):

| Method | Path | Doc |
|--------|------|-----|
| `GET` | `/sprint-stats` | §2.1, §6.1 |
| `GET` | `/` | §6.1 |
| `POST` | `/` | §6.2 |
| `POST` | `/bulk` | §2.1, §6.13 |
| `PATCH` | `/:id/rank` | §2.1, §6.14 |
| `PATCH` | `/:id/status` | §6.5 |
| `PATCH` | `/:id/reorder`, `/:id/position` | §6.6 |
| `PATCH` / `PUT` | `/:id`, `/:id/update` | §6.4 |
| `GET` | `/:id/activity` | §6.11 |
| `GET` | `/:id` | §6.3, §9.3 |
| `DELETE` / `POST` | `/:id`, `/:id/archive` | §6.7 |
| `POST` / `PUT` / `PATCH` / `DELETE` | `/:id/comments`, `/:id/comments/:commentId` | §6.8 |
| `POST` / `GET` / `DELETE` | `/:id/attachments`, `/:id/attachments/:attachId/download` | §6.9 |
| `GET` | `/:id/history` | §6.10 |
| `POST` / `DELETE` | `/:id/dependencies`, `/:id/dependencies/:depId` | §6.12 |

---

## 0. Admin Project Detail Page API map (what to call, by role)

This section matches `AdminProjectDetailPage` usage and adds role-aware guidance so frontend can decide what to show for `org_admin` / `manager` vs `employee`.

### 0.1 Core page data

| UI block | API | Admin/Manager | Employee | Frontend handling |
|---|---|---|---|---|
| Project header / overview | `GET /projects/:projectId` | ✅ | ✅ (if member/allowed) | Load first; if `403`, show "no access". |
| Kanban board data | `GET /projects/:projectId/kanban` | ✅ | ✅ | Primary source for columns + board cards. |
| Fallback task feed | `GET /tasks?projectId=...` | ✅ | ✅ | Use only if kanban payload is partial in UI logic. |
| Sprints list | `GET /projects/:projectId/sprints` | ✅ | ✅ | Required for sprint tabs, filters, create-task sprint select. |
| Project members | `GET /projects/:projectId/members` | ✅ | ✅ | Populate member chips/avatars on details page. |
| Project board settings view | `GET /projects/:projectId/board` | ✅ | ✅ | Read-only view allowed; write requires elevated role. |

### 0.2 Member management and user picker

| Action | API | Admin/Manager | Employee | Notes |
|---|---|---|---|---|
| Open user picker | `GET /users?page=&limit=&search=` | ✅ | ❌ | Gateway role-guarded (`org_admin`, `manager`). |
| Read one user | `GET /users/:userId` | ✅ | ✅ | Useful for rendering chips if only ids are available. |
| Add project member | `POST /projects/:projectId/members` | ✅ | ❌ | Body: `{ "userId": "<uuid>", "role"?: "member" }`. |
| Remove project member | `DELETE /projects/:projectId/members/:memberUserId` | ✅ | ❌ | No body. |

### 0.3 Board edits, backlog, sprints, archived

| Domain | API | Admin/Manager | Employee | Notes |
|---|---|---|---|---|
| Add/update/delete/reorder columns | `POST/PATCH/DELETE /projects/:id/columns...`, `PATCH /projects/:id/columns/reorder` | ✅ | ❌ | Hide column settings for employees. |
| Create task | `POST /tasks` | ✅ | ✅ (capability-based in service) | Include `projectId`, optional `columnId`, optional `sprintId`. |
| Reorder/move task | `PATCH /tasks/:taskId/reorder` | ✅ | ✅ (capability-based) | Body from `ReorderTaskDto`. |
| Update task fields / assignee | `PATCH /tasks/:taskId` (or `PATCH /tasks/:taskId/update`) | ✅ | ✅ (capability-based) | Same DTO; use alias if client/proxy path issues. |
| Backlog/task list/filter | `GET /tasks?...` | ✅ | ✅ | Use query filters (`projectId`, `sprintId`, etc.). |
| Archived task list | `GET /tasks/archived?projectId=...` | ✅ | ✅ | Separate tab/view recommended. |
| Archive/unarchive task | `POST /tasks/:id/archive`, `POST /tasks/:id/unarchive` | ✅ | ⚠️ usually ❌ | Gateway enforces manager/org_admin/super_admin. |
| Board settings save | `PUT /projects/:projectId/board` | ✅ | ❌ | Keep employee as read-only board settings. |
| Sprint create/start/complete | `POST /projects/:id/sprints`, `POST /projects/sprints/:id/start`, `POST /projects/sprints/:id/complete` | ✅ | ❌ | Manager/admin only. |

### 0.4 Task detail side panel APIs

When task details open, the page may call:

- `GET /tasks/:id`
- `PATCH /tasks/:id` and `PATCH /tasks/:id/status`
- `POST/PUT/PATCH/DELETE /tasks/:id/comments...`
- `POST/GET/DELETE /tasks/:id/attachments...`
- `GET /tasks/:id/history`, `GET /tasks/:id/activity`
- `POST/DELETE /tasks/:id/dependencies...`
- `POST /tasks/:id/archive`, `POST /tasks/:id/unarchive` (role-gated)

### 0.5 Task timer APIs used from project page

For task cards or task panel timer controls:

- `POST /time/task/:taskId/start`
- `POST /time/task/:taskId/pause`
- `POST /time/task/:taskId/resume`
- `POST /time/task/:taskId/stop`

These are authenticated user actions and are typically available to both admin/manager and employee users who can access the task.

### 0.6 Practical frontend orchestration (React Query-friendly)

Use these query groups and invalidations to keep the page consistent:

- **Core keys:** `project`, `projectMembers`, `projectKanban`, `projectSprints`, `projectBoard`, `projectTasks`, `projectArchivedTasks`.
- **After member add/remove:** invalidate `projectMembers`, and optionally `project` if counts are shown.
- **After column mutations:** invalidate `projectKanban` and `projectBoard`.
- **After task create/update/reorder/status:** invalidate `projectKanban`, `projectTasks`, and affected `taskDetail`.
- **After sprint lifecycle actions:** invalidate `projectSprints`, `projectTasks`, `projectKanban`, `sprintStats`.
- **After archive/unarchive task:** invalidate both `projectTasks` and `projectArchivedTasks`.

### 0.7 Request/response envelope reminder

All endpoints return the gateway envelope:

```json
{
  "success": true,
  "data": {},
  "meta": {},
  "request_id": "..."
}
```

On errors:

```json
{
  "success": false,
  "error": {
    "code": "FORBIDDEN|VALIDATION_ERROR|NOT_FOUND|...",
    "message": "..."
  }
}
```

---

## 0.8 Frontend completion checklist (admin + employee project pages)

Use this as a delivery checklist. Mark each item done in your tracker.

### A) Foundations

- [ ] API base URL points to gateway `/v1` and auth token is attached to all project/task/time requests.
- [ ] Global API error handler maps `401`, `403`, `404`, `VALIDATION_ERROR` to user-friendly messages/toasts.
- [ ] Shared response parser expects `{ success, data, meta, request_id }` envelope on all calls.
- [ ] React Query (or equivalent) keys are standardized (`project`, `projectKanban`, `projectMembers`, `projectTasks`, `projectSprints`, `projectBoard`, `projectArchivedTasks`).

### B) Project detail core

- [ ] Project header loads from `GET /projects/:projectId`.
- [ ] Kanban board loads from `GET /projects/:projectId/kanban`.
- [ ] Fallback list loads from `GET /tasks?projectId=...` if board payload is partial.
- [ ] Members list loads from `GET /projects/:projectId/members`.
- [ ] Sprints list loads from `GET /projects/:projectId/sprints`.
- [ ] Board config loads from `GET /projects/:projectId/board`.

### C) Admin/manager-only controls

- [ ] Edit project (`PATCH /projects/:projectId`) wired and role-gated in UI.
- [ ] Archive/unarchive project (`POST /projects/:id/archive`, `POST /projects/:id/unarchive`) wired and role-gated.
- [ ] Member picker uses `GET /users` with search + pagination.
- [ ] Add/remove member (`POST/DELETE /projects/:id/members...`) wired and role-gated.
- [ ] Column CRUD + reorder (`POST/PATCH/DELETE /projects/:id/columns...`, `PATCH /columns/reorder`) wired and role-gated.
- [ ] Board settings save (`PUT /projects/:id/board`) wired and role-gated.
- [ ] Sprint create/start/complete APIs wired and role-gated.

### D) Employee/contributor flows

- [ ] Employee sees read-only controls where org-level operations are forbidden.
- [ ] Employee can open board, task lists, and task detail when project membership allows.
- [ ] Employee task mutations rely on backend capability results (handle `403` gracefully without breaking page state).

### E) Task lifecycle

- [ ] Create task (`POST /tasks`) supports `projectId`, optional `columnId`, optional `sprintId`.
- [ ] Update task fields (`PATCH /tasks/:id` and/or alias `PATCH /tasks/:id/update`) wired.
- [ ] Reorder/move task (`PATCH /tasks/:id/reorder`) wired from drag-and-drop.
- [ ] Change status (`PATCH /tasks/:id/status`) wired from quick actions/detail panel.
- [ ] Backlog and sprint filters via `GET /tasks` query params (`sprintId`, `inBacklog`, etc.) are implemented.
- [ ] Archived tasks tab uses `GET /tasks/archived?projectId=...`.
- [ ] Archive/unarchive task wired with proper role UX (manager/admin/super_admin only).

### F) Task detail panel

- [ ] Task detail fetch (`GET /tasks/:id`) implemented.
- [ ] Comments CRUD implemented.
- [ ] Attachments upload/download/delete implemented.
- [ ] History/activity endpoints integrated where shown.
- [ ] Dependencies add/remove integrated if panel exposes them.

### G) Timer integration

- [ ] Task timer start/pause/resume/stop endpoints integrated.
- [ ] Timer state updates visible on card and detail panel.
- [ ] Timer failures do not block other task actions.

### H) Data consistency (must-have invalidations)

- [ ] After member add/remove: invalidate `projectMembers` (+ optional `project`).
- [ ] After column changes: invalidate `projectKanban` and `projectBoard`.
- [ ] After task create/update/reorder/status: invalidate `projectKanban`, `projectTasks`, and affected `taskDetail`.
- [ ] After sprint actions: invalidate `projectSprints`, `projectTasks`, `projectKanban`, `sprintStats`.
- [ ] After task archive/unarchive: invalidate both active and archived task queries.

### I) QA / acceptance

- [ ] Admin user can complete full project management flow end-to-end without API errors.
- [ ] Manager user can complete same flow except org-admin-only archive/delete project operations.
- [ ] Employee user can work tasks but cannot access restricted admin endpoints/buttons.
- [ ] Empty states, loading states, and retry states are present for every major panel.
- [ ] Swagger-tested sample requests for all critical mutations are saved for QA regression.

---

## 1. Success and error envelopes

### 1.1 Success

Shape from `wrapResponse` / `IApiResponse`:

```json
{
  "success": true,
  "data": <payload>,
  "meta": { ... },
  "request_id": "<optional correlation id>"
}
```

- **`meta`** appears on **list** endpoints (pagination). Fields typically include: `page`, `limit`, `total`, `totalPages`, and where implemented `hasNext`, `hasPrev`.
- **`request_id`** is set when the gateway attaches a request id (snake_case in the shared type).

### 1.2 Errors

On failure, expect `success: false` and an `error` object with at least `code` and `message` (see `RPC_ERROR_CONTRACT.md`). Frontend should handle **`401`** (auth), **`403`** (forbidden / capability), **`404`**, **`400`** (validation), and show server messages when present.

---

## 2. Two layers of “who can do what”

| Layer | What it is | Where it shows up |
|--------|------------|-------------------|
| **Org JWT role** | `super_admin`, `org_admin`, `manager`, `employee` | Token claims; some gateway routes use `@Roles(...)` (e.g. only `org_admin` + `manager` can create a project). |
| **Project membership + capabilities** | Per-project access (`issue:create`, `issue:transition`, …) | Enforced in **task-svc** / **project-svc** via `PROJECT.CHECK_CAPABILITY` and friends. |

**Rule of thumb for the UI:**

- If a route is gated by **`@Roles(UserRole.ORG_ADMIN, UserRole.MANAGER)`** in the gateway, only those **org roles** can call it, regardless of project role.
- Everything else (most task mutations) depends on **project capabilities** — an **employee** who is a **developer** on the project can create and move issues; a **viewer** cannot.
- **Sprint admin** (create/start/complete sprint) is **`@Roles(ORG_ADMIN, MANAGER)`** on the gateway. **Developers** use capabilities for **issue** edits (`issue:transition`, `issue:reorder`, …) — see [`PERMISSION_MATRIX.md`](./PERMISSION_MATRIX.md).

### 2.1 Jira-like module — backlog, sprints, Kanban (end-to-end API map)

Use this to build **Backlog**, **Sprint planning**, **Sprint board**, and **Kanban** screens.

| UX | HTTP | Notes |
|----|------|--------|
| **Product backlog list** (not in any sprint) | `GET /v1/tasks?projectId=…&inBacklog=true` | Paginated; combine with `assigneeId`, `status`, `priority`, `label` |
| **Issues in a sprint** | `GET /v1/tasks?projectId=…&sprintId=<uuid>` | Mutually exclusive with `inBacklog` in typical UI |
| **Sprint progress** (points + counts) | `GET /v1/tasks/sprint-stats?projectId=…&sprintId=…` | Returns `issueCount`, `completedIssueCount`, `totalStoryPoints`, `completedStoryPoints` |
| **Create issue (defaults)** | `POST /v1/tasks` | **`columnId` optional** → first non-done column. **`sprintId`** optional. **`storyPoints`** optional. New issues default to **backlog** unless a sprint is set |
| **Update fields** | `PATCH /v1/tasks/:id` | **`sprintId`**: set UUID to add to sprint, **`null`** to return to backlog. **`storyPoints`**, assignee, priority, etc. |
| **Drag order + move sprint/backlog** | `PATCH /v1/tasks/:id/rank` | Body: `{ "rank": <number>, "sprintId"?: <uuid \| null> }` — updates **rank** and optionally **sprint** in one call |
| **Kanban column drag** | `PATCH /v1/tasks/:id/reorder` | `{ "columnId", "position" }` — status from column mapping |
| **Bulk assign / bulk move to sprint** | `POST /v1/tasks/bulk` | `{ "issueIds": [...], "updates": { "assigneeId"?, "status"?, "sprintId"? } }` |
| **Sprint lifecycle** | `GET/POST /v1/projects/:id/sprints`, `POST /v1/projects/sprints/:id/start|complete` | Complete sprint: `incompleteIssueStrategy`, `nextSprintId` |
| **Realtime** | Socket.IO `project:{projectId}` | `issue:*`, `sprint:*`, `issue:ranked` |

**Response fields:** each task in list/detail includes **`sprintId`**, **`inBacklog`** (`true` when `sprintId` is null), **`storyPoints`**, **`position`** (rank), **`reporterId`**, etc.

**Completed sprints:** issues whose sprint is **completed** are **read-only** for mutations (403) until data is adjusted outside normal flows — avoids editing closed sprint work.

**Optional “Backlog” column:** add a Kanban column named **`Backlog`**; task-svc maps it to workflow status **`backlog`**. Default new projects still use **To Do** as the first column unless you add a Backlog column via column API.

### 2.2 Archive / Unarchive APIs (frontend handling)

| Use case | HTTP endpoint | Notes |
|---|---|---|
| List archived projects | `GET /v1/projects?status=archived` | Active projects: `status=active` |
| Archive project | `POST /v1/projects/:id/archive` | org admin only |
| Unarchive project | `POST /v1/projects/:id/unarchive` | sets project status back to `active` |
| List active tasks | `GET /v1/tasks?projectId=:id` | default excludes archived tasks |
| List archived tasks | `GET /v1/tasks/archived?projectId=:id` | paginated; same filters as `/v1/tasks` |
| Archive task | `POST /v1/tasks/:id/archive` | soft-delete (`deleted_at` set) |
| Archive task (alias) | `DELETE /v1/tasks/:id` | same behavior as archive |
| Unarchive task | `POST /v1/tasks/:id/unarchive` | restores soft-deleted task |

Frontend flow recommendation:

1. **Archive action:** optimistic remove from active list, call archive endpoint, then refetch active + archived list.
2. **Unarchive action:** optimistic remove from archived list, call unarchive endpoint, then refetch active + archived list.
3. **Project details page:** if project was archived, show banner with **Unarchive project** CTA for admins.
4. **Filters/UI tabs:** keep explicit tabs (`Active` / `Archived`) instead of mixed list for clarity and safer bulk actions.

---

## 3. Workflow (status, columns, transitions)

### 3.1 What “workflow” means here

1. Each **issue** has a **workflow status** (string), e.g. `todo`, `in_progress`, `review`, `done`, `cancelled`, and optionally `backlog` in stored data / default graph.
2. Each **project** has **columns** (Kanban). Creating an issue requires a **`columnId`**; the service **maps** that column to an initial **status**.
3. **Moving cards** on the board uses:
   - **`PATCH /tasks/:id/reorder`** — changes **column** + **rank** (`position` in API maps to issue `rank`).
   - **`PATCH /tasks/:id/status`** — changes **workflow status** when you want an explicit transition (often from a detail panel or a “Mark done” control).

### 3.2 Transition graph (`workflowConfig`)

- Stored on the project as **`workflowConfig`**: `{ "version": 1, "transitions": { "<status>": ["<next>", ...] } }`.
- If `workflowConfig` is **null**, the backend uses **`DEFAULT_WORKFLOW_CONFIG_V1`** (see `project-svc` `workflow/default-workflow.ts`), which includes keys such as **`backlog`**, **`todo`**, **`in_progress`**, **`review`**, **`done`**, **`cancelled`**.
- **HTTP status change** body is validated by the gateway with **`ChangeStatusDto`**, which only allows:  
  **`todo` | `in_progress` | `review` | `done` | `cancelled`** (no `backlog` in that DTO).  
  So the UI for **`PATCH /tasks/:id/status`** should use those five values; column placement handles backlog-like columns if the project maps them.

### 3.3 How the frontend should use this

1. Load **`GET /projects/:id`** and read **`workflowConfig`** (may be `null` — then assume default transitions server-side).
2. Build a **“allowed next statuses”** list: `workflowConfig.transitions[currentStatus]` (or default graph).
3. For **drag-and-drop**, call **`PATCH /tasks/:id/reorder`** with the **target `columnId`** and numeric **`position`**. The service resolves column → status as needed.
4. For **explicit transitions** (e.g. Done), call **`PATCH /tasks/:id/status`** with `{ "status": "done" }` (optional `"comment"`).

### 3.4 Kanban payload (what the board shows)

**`GET /projects/:id/kanban`** returns:

```json
{
  "success": true,
  "data": {
    "columns": [
      {
        "id": "<uuid>",
        "name": "…",
        "position": 0,
        "color": "#…",
        "isDoneCol": false,
        "projectId": "<uuid>",
        "tasks": [
          {
            "id": "<uuid>",
            "title": "…",
            "priority": "High",
            "assignee": null,
            "dueDate": "…",
            "estimatedHours": "…",
            "actualHours": "…",
            "status": "todo",
            "isOverdue": false,
            "hasActiveTimer": false
          }
        ]
      }
    ]
  }
}
```

(Task objects in Kanban are a **subset**; full detail is **`GET /tasks/:id`**.)

### 3.5 Backlog, sprints, and Scrum — is this “handled” for the frontend?

**Scrum** is not a single API flag: it is how you **combine** project **`type`**, **columns**, **workflow**, **sprints**, and **issues** (`sprintId`). Server-side list filters and sprint moves are on HTTP — see **§2.1** for the full map.

| Concept | What exists today | Typical frontend approach |
|--------|-------------------|---------------------------|
| **Sprint lifecycle** | **Yes.** `GET/POST /projects/:id/sprints`, start/complete (§5.12). | Sprints UI + `incompleteIssueStrategy` on complete; **`sprint:started` / `sprint:completed`** (§7). |
| **Product backlog** | **`GET /tasks?projectId=&inBacklog=true`** | Server filters `sprint_id IS NULL`; add `label`, `assigneeId`, etc. |
| **Sprint backlog** | **`GET /tasks?projectId=&sprintId=<uuid>`** | Same list API; **`GET /tasks/sprint-stats`** for points/progress (§6.15). |
| **Move issue ↔ sprint / backlog** | **`PATCH /tasks/:id`** (`sprintId` / `null`), **`PATCH /tasks/:id/rank`**, **`POST /tasks/bulk`** | Drag-and-drop rank + sprint; bulk planning. |
| **Kanban vs sprint board** | **`GET /projects/:id/kanban`** is **project-wide** columns. | Per-sprint board: use **filtered task list** by `sprintId` + same column/status model. |

**Summary:** use **§2.1** as the single checklist for Jira-like flows; **§8** lists only remaining gaps (search, worklogs, etc.).

---

## 4. Pages by persona (suggested IA)

Use this to split **admin / lead** surfaces vs **individual contributor** surfaces. Exact labels depend on your product; **HTTP + capability** columns are authoritative.

### 4.1 Org admin & manager (JWT: `org_admin` or `manager`)

These users can call gateway routes that require **`@Roles(ORG_ADMIN, MANAGER)`** **without** being blocked at the edge.

| Page | Purpose | Key APIs |
|------|---------|----------|
| **Org project directory** | List/search all projects they may access | `GET /projects?page&limit&status&search` |
| **Create project** | New project | `POST /projects` |
| **Project settings (org)** | Rename, dates, color, archive project | `PATCH /projects/:id`, `POST /projects/:id/archive` |
| **Members & access** | Add/remove users | `GET/POST/DELETE /projects/:id/members` |
| **Board configuration** | Swimlanes, WIP JSON | `GET/PUT /projects/:id/board` |
| **Column management** | Add/rename/delete/reorder columns | `POST/PATCH/DELETE /projects/:id/columns…`, `PATCH …/columns/reorder` |
| **Sprint management** | Create/start/complete sprints | `GET/POST /projects/:id/sprints`, `POST /projects/sprints/:id/start`, `POST /projects/sprints/:id/complete` |
| **Backlog / sprint backlog** | Unscheduled vs in-sprint work | §3.5 — `GET /tasks?projectId=…` + **client filter** on `sprintId` (no server `sprintId` filter yet) |
| **Versions** | Releases | `GET/POST /projects/:id/versions` |
| **Epics list** | Epic-level view (aggregated) | `GET /projects/:id/epics` |

**Note:** Updating **`workflowConfig`** via HTTP is **not** wired in the gateway DTO yet (see §10). Admins may need a follow-up API change to persist workflow JSON from the UI.

### 4.2 Employee (JWT: `employee`) — typical contributor

No access to org-only project **creation** / **column** / **sprint** / **board PUT** routes **unless** your product also grants them `manager`/`org_admin`. They work through **project membership**:

| Page | Purpose | Key APIs |
|------|---------|----------|
| **My projects** | Projects they belong to | `GET /projects` |
| **Project overview** | Same as others with view access | `GET /projects/:id` |
| **Board** | Work the board (project-wide columns) | `GET /projects/:id/kanban`, `PATCH /tasks/:id/reorder`, `PATCH /tasks/:id/status` |
| **Backlog / list** | All issues or filtered backlog | `GET /tasks?projectId=…` — see §3.5 for **sprint vs backlog** filtering |
| **Sprint-scoped board** (optional) | Same APIs, filtered data | §3.5 — filter by `sprintId` from issue detail / list; Kanban endpoint is **not** sprint-scoped |
| **Issue detail** | Full issue | `GET /tasks/:id`, comments, attachments, history |
| **Activity** | Audit trail | `GET /tasks/:id/activity` |
| **Time** (if you build it) | Timers | `/v1/time/...` (see gateway `time.controller.ts`) |

**Capability-driven buttons** (for everyone, including employees):

- **Create issue:** allowed if capability **`issue:create`** (see matrix).
- **Edit / transition / reorder:** **`issue:edit_*`**, **`issue:transition`**, **`issue:reorder`** as applicable.
- **Comment:** **`comment:add`** (viewers can comment per matrix).
- **Archive issue:** gateway restricts **DELETE** `/tasks/:id` to **manager / org_admin / super_admin** — not a typical employee action.

---

## 5. Projects API — requests & responses

### 5.1 `POST /projects` — Create

**Roles:** `org_admin`, `manager`.

**Request body:**

| Field | Type | Required |
|-------|------|----------|
| `name` | string (min 2) | ✓ |
| `description` | string | |
| `startDate` | string | |
| `targetDate` | string | |
| `teamIds` | string[] (UUID v4) | |
| `color` | hex color | |
| `estimatedHours` | number | |

**Response `data`:** created **project** object (shape includes at least `id`, `name`, `organizationId`, `key`, `status`, `color`, timestamps; exact fields match `project-svc`).

---

### 5.2 `GET /projects` — List

**Query:**

| Param | Type | Notes |
|-------|------|--------|
| `page` | number | default 1 |
| `limit` | number | default 25, max 100 |
| `status` | `active` \| `archived` | |
| `search` | string | |

**Response:** `data` = array of projects; `meta` = pagination.

---

### 5.3 `GET /projects/:id` — Detail

**Response `data`:** project fields spread with:

| Field | Meaning |
|-------|---------|
| `members` | Project members |
| `teams` | Linked teams |
| `columns` | Columns ordered by `position` |
| `board` | Board row (JSON config) |
| `stats` | Progress counts from project service |
| `workflowConfig` | `null` or `{ version: 1, transitions: { … } }` |

---

### 5.4 `PATCH /projects/:id` — Update

**Roles:** `org_admin`, `manager`.

**Request body (all optional):**

| Field | Type |
|-------|------|
| `name` | string (min 2) |
| `description` | string |
| `status` | `active` \| `archived` \| `completed` |
| `startDate` | string |
| `targetDate` | string |
| `teamIds` | UUID[] |
| `color` | hex |
| `estimatedHours` | number |
| `isArchived` | boolean |

**Response `data`:** updated project.

---

### 5.5 `POST /projects/:id/archive` or `DELETE /projects/:id`

**Roles:** `org_admin` only.

**Response `data`:** service result (e.g. success payload).

---

### 5.6 `GET /projects/:id/members`

**Response `data`:** array of member rows (`userId`, `role`, …).

---

### 5.7 `POST /projects/:id/members`

**Roles:** `org_admin`, `manager`.

**Request body:**

| Field | Type |
|-------|------|
| `userId` | UUID |
| `role` | `owner` \| `contributor` \| `viewer` |

**Response `data`:** created/updated member record.

---

### 5.8 `DELETE /projects/:id/members/:memberUserId`

**Roles:** `org_admin`, `manager`.

---

### 5.9 `GET /projects/:id/kanban`

**Response:** see §3.4.

---

### 5.10 `GET /projects/:id/board` / `PUT /projects/:id/board`

**PUT roles:** `org_admin`, `manager`.

**PUT body (typical):**

```json
{
  "type": "scrum",
  "columns": [],
  "swimlaneType": null,
  "wipLimits": null
}
```

(Exact schema is project-svc board entity JSON.)

---

### 5.11 Columns

| Endpoint | Body | Roles (gateway) |
|----------|------|------------------|
| `POST /projects/:id/columns` | `CreateColumnDto`: `name` (required), `color?`, `position?` | org_admin, manager |
| `PATCH /projects/:id/columns/:columnId` | `name?`, `color?`, `isDoneCol?` | org_admin, manager |
| `DELETE /projects/:id/columns/:columnId` | — | org_admin, manager |
| `PATCH /projects/:id/columns/reorder` | `{ "columnIds": ["<uuid>", ...] }` | org_admin, manager |

---

### 5.12 Sprints

| Endpoint | Request | Roles (gateway) |
|----------|---------|-------------------|
| `GET /projects/:id/sprints` | — | any authenticated with access |
| `POST /projects/:id/sprints` | `name` (required), `goal?`, `startDate?`, `endDate?`, `capacity?` | org_admin, manager |
| `POST /projects/sprints/:sprintId/start` | — | org_admin, manager |
| `POST /projects/sprints/:sprintId/complete` | `velocity?`, `incompleteIssueStrategy?` (`backlog` \| `next_sprint` \| `keep`), `nextSprintId?` | org_admin, manager |

**Response `data`:** sprint object or completion summary from service.

---

### 5.13 `GET /projects/:id/epics`

**Response `data`:** list payload (task-svc aggregation; treat as epics/issues with epic type).

---

### 5.14 Versions

| Endpoint | Body |
|----------|------|
| `GET /projects/:id/versions` | — |
| `POST /projects/:id/versions` | `name` (required), `description?`, `releaseDate?`, `status?` |

**Roles:** `POST` requires `org_admin`, `manager`.

---

## 6. Tasks API — requests & responses

### 6.1 `GET /tasks` — List

**Query:**

| Param | Required | Notes |
|--------|----------|--------|
| `projectId` | **Yes** | UUID |
| `assigneeId` | | UUID |
| `status` | | string |
| `priority` | | `critical` \| `high` \| `medium` \| `low` |
| `sprintId` | | UUID — filter issues in that sprint |
| `inBacklog` | | `true` / `1` — only `sprint_id IS NULL` (product backlog) |
| `label` | | single tag; issue must include this label |
| `page`, `limit` | | numbers |

**Response:** `data` = **array** of task-like objects; `meta` includes pagination.

**Task-like object (illustrative)** — `GET` list / detail align with `issue` + `toTaskLike` mapping:

| Field | Notes |
|-------|--------|
| `id`, `projectId`, `key`, `title`, `description` | |
| `status` | workflow status string |
| `priority` | e.g. `High` / `Medium` (service formatting) |
| `assigneeId`, `reporterId`, `columnId` | `columnId` derived from status + columns |
| `tags` | from `labels` |
| `estimatedHours`, `actualHours` | strings from seconds |
| `parentTaskId`, `versionId`, `position` (rank) | |
| `sprintId`, `inBacklog`, `storyPoints` | sprint + backlog semantics; see §2.1 |
| `isArchived` | from soft delete |

---

### 6.2 `POST /tasks` — Create

**Request body:**

| Field | Type | Required |
|-------|------|----------|
| `projectId` | UUID | ✓ |
| `columnId` | UUID | omit → **first non-done column** (usually “To Do”) |
| `title` | string (1–500) | ✓ |
| `description` | string | |
| `assigneeId` | UUID | |
| `priority` | `critical` \| `high` \| `medium` \| `low` | |
| `dueDate` | string | |
| `estimatedHours` | number | |
| `tags` | string[] | |
| `parentTaskId` | UUID | |
| `versionId` | UUID | fix version |
| `sprintId` | UUID | optional sprint assignment |
| `storyPoints` | number | |

**Response `data`:** created task-like object.

---

### 6.3 `GET /tasks/:id` — Detail

**Response `data`:** task-like object plus nested **`comments`**, **`attachments`**, **`history`**, **`links`** (if loaded by task-svc).

---

### 6.4 `PATCH` / `PUT /tasks/:id` — Update

Aliases: `/tasks/:id/update`.

**Request body (all optional):**

| Field | Type |
|-------|------|
| `title` | string |
| `description` | string |
| `assigneeId` | UUID \| `null` |
| `priority` | `critical` \| `high` \| `medium` \| `low` |
| `dueDate` | string |
| `estimatedHours` | number |
| `tags` | string[] |
| `parentTaskId` | UUID \| `null` |
| `versionId` | UUID \| `null` |
| `sprintId` | UUID \| `null` | `null` → return to product backlog |
| `storyPoints` | number \| `null` | |

---

### 6.5 `PATCH /tasks/:id/status`

**Request body:**

```json
{
  "status": "todo | in_progress | review | done | cancelled",
  "comment": "optional transition comment"
}
```

---

### 6.6 `PATCH /tasks/:id/reorder` (alias `/tasks/:id/position`)

**Request body:**

```json
{
  "columnId": "<uuid>",
  "position": 2
}
```

`position` is the **0-based insert index** in the target column’s card list **after removing the dragged card** — the same meaning as **react-beautiful-dnd** / **`reorder(list, sourceIndex, destinationIndex)`** where `destinationIndex` is applied to the list **after** `splice(sourceIndex, 1)`. It is **not** the task’s `position` / `rank` from `GET` (those are weights like `1000`, `2000`). If your library reports the card’s **final** index in the **full** column list instead, convert: `insertIndex = destIndex > sourceIndex ? destIndex - 1 : destIndex`.

---

### 6.7 `DELETE /tasks/:id` or `POST /tasks/:id/archive`

**Roles:** `manager`, `org_admin`, `super_admin`.

---

### 6.8 Comments

| Method | Path | Body |
|--------|------|------|
| POST | `/tasks/:id/comments` | `{ "content": "<non-empty string>" }` |
| PATCH/PUT | `/tasks/:id/comments/:commentId` | same body |
| DELETE | `/tasks/:id/comments/:commentId` | — |

---

### 6.9 Attachments

| Method | Path | Notes |
|--------|------|--------|
| POST | `/tasks/:id/attachments` | `multipart/form-data`, field name **`file`** |
| GET | `/tasks/:id/attachments/:attachId/download` | binary stream |
| DELETE | `/tasks/:id/attachments/:attachId` | — |

---

### 6.10 `GET /tasks/:id/history`

**Response `data`:** history entries (field-level changes).

---

### 6.11 `GET /tasks/:id/activity`

**Query:** `limit` (default 50), `offset` (default 0).

**Response:** `data` = array of rows such as:

| Field | Meaning |
|-------|---------|
| `id` | activity id |
| `issueId` | |
| `actorUserId` | who acted |
| `action` | e.g. `created`, `updated`, `status_changed`, `comment_added`, `assigned`, … |
| `payload` | JSON details |
| `createdAt` | timestamp |

`meta`: `total`, plus pagination-style `page` / `limit` / `totalPages` from gateway wrapper.

---

### 6.12 Dependencies

| Method | Path | Body |
|--------|------|------|
| POST | `/tasks/:id/dependencies` | `{ "dependsOnId": "<uuid>" }` **or** `{ "dependsOnTaskId": "<uuid>" }` (one required) |
| DELETE | `/tasks/:id/dependencies/:depId` | — |

---

### 6.13 `POST /tasks/bulk` — Bulk update

**Request body:**

```json
{
  "issueIds": ["<uuid>", "..."],
  "updates": {
    "assigneeId": "<uuid> | null",
    "status": "todo",
    "sprintId": "<uuid> | null"
  }
}
```

Any subset of `updates` fields may be sent. **Roles/capabilities** apply per issue (membership + edit rules).

**Response `data`:** e.g. `{ "updated": <number> }`.

---

### 6.14 `PATCH /tasks/:id/rank` — Rank + optional sprint

**Request body:**

```json
{
  "rank": 5000,
  "sprintId": "<uuid> | null | omitted"
}
```

Updates **rank** (`position` in API responses) and, when `sprintId` is provided, **sprint membership** (move between backlog ↔ sprint). Uses **`issue:reorder`** capability.

---

### 6.15 `GET /tasks/sprint-stats` — Sprint aggregates

**Query:** `projectId` (required), `sprintId` (required).

**Response `data`:** `{ "issueCount", "completedIssueCount", "totalStoryPoints", "completedStoryPoints" }` (done/cancelled treated as completed).

---

## 7. Realtime (Socket.IO)

Join room **`project:{projectId}`** after your app’s socket handshake (see `ws-gateway`).

| Event (client) | When |
|----------------|------|
| `issue:created`, `issue:updated`, `issue:deleted` | Issue lifecycle |
| `issue:assignee_changed` | Assignee |
| `issue:commented`, `issue:comment_added` | Comments |
| `issue:ranked` | Ordering / sprint |
| `sprint:started`, `sprint:completed` | Sprints |

---

## 8. Known gaps (not on gateway HTTP)

Features below exist in **task-svc / project-svc** (or NATS) but are **still missing or incomplete** as **documented HTTP** for the frontend:

| Need | Status |
|------|--------|
| RWQL / saved search | NATS `TASK.SEARCH_ISSUES` — no dedicated HTTP search route |
| Worklogs | NATS `TASK.ADD_WORKLOG` / `LIST_WORKLOGS` |
| Issue links CRUD | NATS `TASK.ADD_ISSUE_LINK` / `REMOVE_ISSUE_LINK` — detail GET may still include links |
| Automation admin | No HTTP in gateway |
| Persist `workflowConfig` from UI | Extend `UpdateProjectDto` + validation whitelist |

**Sprint/backlog:** list filters, **`PATCH` sprint/story points**, **`/rank`**, **`/bulk`**, and **`/sprint-stats`** are implemented — see **§2.1** and **§6.13–§6.15**.

---

## 9. OpenAPI-style schemas (`GET /projects/:id`, `GET /tasks/:id`)

These definitions match the **gateway** JSON shape: **`wrapResponse`** wraps payloads as `{ success: true, data: … }` (see §1). Below, **`data`** is the inner object.

**Serialization notes (all endpoints):**

- `Date` values from TypeORM are JSON-serialized as **ISO 8601 strings** (use `format: date-time` in OpenAPI).
- **`bigint`** columns (e.g. attachment `fileSize`) may appear as **string** or **number** in JSON depending on driver/config — treat as string for safety if you need exact large values.

### 9.1 Code alignment (field-by-field)

| Endpoint | Controller | Service / return |
|----------|------------|------------------|
| `GET /v1/projects/:id` | `gateway` `project.controller.ts` → `PROJECT.GET_BY_ID` | `project-svc` `project-svc.controller.ts` `getById`: `{ ...project, members, teams, columns, board, stats }` |
| `GET /v1/tasks/:id` | `gateway` `task.controller.ts` → `TASK.GET_BY_ID` | `task-svc` `task-svc.controller.ts` `getById`: `toTaskLike(issue)` + `comments`, `attachments`, `history`, `dependencies` |

**Entities / helpers:**

- Project: `project-svc` `entities/project.entity.ts`, `kanban-column.entity.ts`, `project-member.entity.ts`, `project-team.entity.ts`, `project-board.entity.ts`
- Stats: `project-svc` `project.service.ts` `computeProgress`
- Issue / task-like: `task-svc` `entities/issue.entity.ts`, `services/issue.service.ts` `toTaskLike`
- Nested: `issue-comment.entity.ts`, `issue-attachment.entity.ts`, `issue-status-history.entity.ts`
- **`dependencies`:** only **`issue_links`** with `linkType === 'blocks'` **and** `targetId ===` current issue (`task-svc.controller.ts` `getById`). Other link types are **not** loaded on this GET.

---

### 9.2 `GET /v1/projects/{id}` — OpenAPI fragment

Use this together with §9.3 in one spec file: **merge** `components.schemas` (and keep a single `bearerAuth` under `components.securitySchemes`).

```yaml
paths:
  /v1/projects/{id}:
    get:
      summary: Get project by ID
      operationId: getProjectById
      security:
        - bearerAuth: []
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
            format: uuid
      responses:
        '200':
          description: Success
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/ProjectDetail'
                  request_id:
                    type: string
                    nullable: true

components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT

  schemas:
    WorkflowConfigV1:
      type: object
      required: [version, transitions]
      properties:
        version:
          type: integer
          enum: [1]
        transitions:
          type: object
          description: Map of source status -> allowed target statuses (see libs/shared project workflow-config)
          additionalProperties:
            type: array
            items:
              type: string

    ProjectStats:
      type: object
      required:
        - todoCount
        - inProgressCount
        - reviewCount
        - doneCount
        - completionPct
      properties:
        todoCount:
          type: integer
        inProgressCount:
          type: integer
        reviewCount:
          type: integer
        doneCount:
          type: integer
        completionPct:
          type: integer
          description: Rounded percentage 0–100

    ProjectMember:
      type: object
      required: [id, projectId, userId, role, joinedAt]
      properties:
        id:
          type: string
          format: uuid
        projectId:
          type: string
          format: uuid
        userId:
          type: string
          format: uuid
        role:
          type: string
          description: >-
            project_members.role — e.g. admin, manager, developer, viewer;
            legacy owner / contributor may appear
        joinedAt:
          type: string
          format: date-time

    ProjectTeam:
      type: object
      required: [id, projectId, teamId]
      properties:
        id:
          type: string
          format: uuid
        projectId:
          type: string
          format: uuid
        teamId:
          type: string
          format: uuid

    KanbanColumn:
      type: object
      required: [id, projectId, name, position, isDoneCol]
      properties:
        id:
          type: string
          format: uuid
        projectId:
          type: string
          format: uuid
        name:
          type: string
        position:
          type: integer
        color:
          type: string
          nullable: true
        isDoneCol:
          type: boolean

    ProjectBoard:
      type: object
      required: [id, projectId, type, columns]
      properties:
        id:
          type: string
          format: uuid
        projectId:
          type: string
          format: uuid
        type:
          type: string
          example: scrum
        columns:
          type: array
          description: JSON column layout (opaque to clients unless documented elsewhere)
          items:
            type: object
            additionalProperties: true
        swimlaneType:
          type: string
          nullable: true
        wipLimits:
          type: object
          nullable: true
          additionalProperties: true

    ProjectDetail:
      type: object
      description: >-
        Spread of Project entity columns plus members, teams, columns, board, stats.
        workflowConfig null => server default graph in task-svc.
        board is null when no project_boards row exists.
      required:
        - id
        - organizationId
        - name
        - key
        - type
        - color
        - isPrivate
        - status
        - createdBy
        - createdAt
        - updatedAt
        - members
        - teams
        - columns
        - stats
      properties:
        id:
          type: string
          format: uuid
        organizationId:
          type: string
        name:
          type: string
        key:
          type: string
          description: Issue key prefix, e.g. RWPT
        description:
          type: string
          nullable: true
        type:
          type: string
          default: scrum
        leadId:
          type: string
          format: uuid
          nullable: true
        iconUrl:
          type: string
          nullable: true
        color:
          type: string
        isPrivate:
          type: boolean
        status:
          type: string
        createdBy:
          type: string
          format: uuid
        createdAt:
          type: string
          format: date-time
        updatedAt:
          type: string
          format: date-time
        workflowConfig:
          oneOf:
            - $ref: '#/components/schemas/WorkflowConfigV1'
            - type: 'null'
        members:
          type: array
          items:
            $ref: '#/components/schemas/ProjectMember'
        teams:
          type: array
          items:
            $ref: '#/components/schemas/ProjectTeam'
        columns:
          type: array
          items:
            $ref: '#/components/schemas/KanbanColumn'
        board:
          oneOf:
            - $ref: '#/components/schemas/ProjectBoard'
            - type: 'null'
        stats:
          $ref: '#/components/schemas/ProjectStats'
```

---

### 9.3 `GET /v1/tasks/{id}` — OpenAPI fragment

**`components.securitySchemes`** and **`WorkflowConfigV1`** (if needed) are defined in §9.2 — merge `components` when building one OpenAPI bundle.

```yaml
paths:
  /v1/tasks/{id}:
    get:
      summary: Get task (issue) by ID
      operationId: getTaskById
      security:
        - bearerAuth: []
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
            format: uuid
      responses:
        '200':
          description: Success
          content:
            application/json:
              schema:
                type: object
                required: [success, data]
                properties:
                  success:
                    const: true
                  data:
                    $ref: '#/components/schemas/TaskDetail'
                  request_id:
                    type: string
                    nullable: true

components:
  schemas:
    IssueComment:
      type: object
      description: >-
        issue_comments row; controller maps taskId = issueId and spreads comment fields.
      required: [id, issueId, taskId, userId, content, isEdited, createdAt, updatedAt]
      properties:
        id:
          type: string
          format: uuid
        issueId:
          type: string
          format: uuid
        taskId:
          type: string
          format: uuid
          description: Same UUID as issueId (alias for API consumers)
        userId:
          type: string
          format: uuid
        content:
          type: string
        isEdited:
          type: boolean
        createdAt:
          type: string
          format: date-time
        updatedAt:
          type: string
          format: date-time

    IssueAttachment:
      type: object
      description: >-
        issue_attachments row; controller maps taskId = issueId, uploadedBy = userId.
      required:
        - id
        - issueId
        - taskId
        - userId
        - uploadedBy
        - fileName
        - createdAt
      properties:
        id:
          type: string
          format: uuid
        issueId:
          type: string
          format: uuid
        taskId:
          type: string
          format: uuid
        userId:
          type: string
          format: uuid
        uploadedBy:
          type: string
          format: uuid
          description: Same as userId (uploader)
        fileName:
          type: string
        fileSize:
          type: string
          nullable: true
          description: bigint serialized as string in many setups
        fileType:
          type: string
          nullable: true
        storagePath:
          type: string
          nullable: true
        createdAt:
          type: string
          format: date-time

    IssueStatusHistory:
      type: object
      required: [id, issueId, toStatus, changedBy, changedAt]
      properties:
        id:
          type: string
          format: uuid
        issueId:
          type: string
          format: uuid
        fromStatus:
          type: string
          nullable: true
        toStatus:
          type: string
        changedBy:
          type: string
          format: uuid
        changedAt:
          type: string
          format: date-time

    IssueDependency:
      type: object
      description: >-
        Derived from issue_links where linkType is blocks and targetId is this issue;
        dependsOnId is source_id (blocking issue).
      required: [id, taskId, dependsOnId, createdAt]
      properties:
        id:
          type: string
          format: uuid
        taskId:
          type: string
          format: uuid
          description: Current issue id (link target)
        dependsOnId:
          type: string
          format: uuid
          description: Issue that must be satisfied first (link source)
        createdAt:
          type: string
          format: date-time

    TaskDetail:
      type: object
      description: >-
        Issue entity fields plus toTaskLike() computed fields, then comments, attachments,
        history, dependencies. Both labels and tags are present (tags mirrors labels).
        Nullable columns may be omitted or null depending on serializer; treat optional
        fields per properties list.
      required:
        - id
        - projectId
        - organizationId
        - key
        - title
        - issueType
        - status
        - priority
        - reporterId
        - originalEst
        - remainingEst
        - timeLogged
        - rank
        - labels
        - customFields
        - createdBy
        - createdAt
        - updatedAt
        - tags
        - actualHours
        - isArchived
        - position
        - comments
        - attachments
        - history
        - dependencies
      properties:
        id:
          type: string
          format: uuid
        projectId:
          type: string
          format: uuid
        organizationId:
          type: string
        key:
          type: string
          example: RWPT-42
        title:
          type: string
        description:
          type: string
          nullable: true
        issueType:
          type: string
          description: epic, story, task, bug, subtask, …
        status:
          type: string
          description: Workflow status string (todo, in_progress, …)
        priority:
          type: string
          description: e.g. Critical, High, Medium, Low (stored casing)
        assigneeId:
          type: string
          format: uuid
          nullable: true
        reporterId:
          type: string
          format: uuid
        epicId:
          type: string
          format: uuid
          nullable: true
        versionId:
          type: string
          format: uuid
          nullable: true
        parentId:
          type: string
          format: uuid
          nullable: true
        parentTaskId:
          type: string
          format: uuid
          nullable: true
          description: Same as parentId (alias from toTaskLike)
        sprintId:
          type: string
          format: uuid
          nullable: true
        storyPoints:
          type: integer
          nullable: true
        originalEst:
          type: integer
          description: Original estimate in seconds
        remainingEst:
          type: integer
        timeLogged:
          type: integer
          description: Logged time in seconds
        rank:
          type: number
          description: Raw rank on issue row
        position:
          type: number
          description: Same as rank (alias from toTaskLike)
        dueDate:
          type: string
          format: date
          nullable: true
        labels:
          type: array
          items:
            type: string
        tags:
          type: array
          items:
            type: string
          description: Same content as labels
        customFields:
          type: object
          additionalProperties: true
        startedAt:
          type: string
          format: date-time
          nullable: true
        completedAt:
          type: string
          format: date-time
          nullable: true
        createdBy:
          type: string
          format: uuid
        createdAt:
          type: string
          format: date-time
        updatedAt:
          type: string
          format: date-time
        deletedAt:
          type: string
          format: date-time
          nullable: true
        isArchived:
          type: boolean
        columnId:
          type: string
          format: uuid
          nullable: true
          description: Derived from status + project columns; null if unmapped
        estimatedHours:
          type: string
          nullable: true
          description: originalEst / 3600 as string, or null
        actualHours:
          type: string
          description: timeLogged / 3600 as string
        comments:
          type: array
          items:
            $ref: '#/components/schemas/IssueComment'
        attachments:
          type: array
          items:
            $ref: '#/components/schemas/IssueAttachment'
        history:
          type: array
          items:
            $ref: '#/components/schemas/IssueStatusHistory'
        dependencies:
          type: array
          items:
            $ref: '#/components/schemas/IssueDependency'
```

---

## Maintenance

When gateway DTOs or `@Roles` change, update this file and [`PERMISSION_MATRIX.md`](./PERMISSION_MATRIX.md).

---

## Jira Architecture V2 Notes (Board / Workflow / Sprint)

### Board vs Workflow separation

- Workflow is the rules engine (statuses + transitions).
- Board is a visual mapping of statuses into columns.
- A project may have multiple boards; each board can map statuses differently.
- Drag pipeline:
  1. resolve target column
  2. resolve mapped target status
  3. validate workflow transition
  4. validate sprint state + capability
  5. apply rank update

### Completed sprint behavior (operation-specific)

- For issues in a completed sprint:
  - `FORBIDDEN` for board operations (reorder/column transition).
  - field edits remain allowed (title/description/assignee/comments).
  - explicit sprint reassignment is allowed via dedicated update/rank APIs.

### Rank contract (string rank source of truth)

- Backend now stores lexicographic rank strings for scalable inserts.
- Frontend should treat rank as opaque and send reorder intent by destination index/column.
- Legacy `position` is retained as compatibility output where available, but ranking truth is `rank`.

### Error handling guidance

- Branch on `error.code`:
  - `FORBIDDEN`: permission or completed-sprint board restriction
  - `INVALID_STATE_TRANSITION`: transition not allowed by workflow
  - `VALIDATION_ERROR`: invalid payload (column/status/sprint/parent rules)

---

## Frontend Implementation Update (Required)

This section is the implementation checklist for frontend teams after the latest project-management upgrades.

## 1) New/Updated Screens

### 1.1 Board Settings (Manager/Admin)

Create or update a **Board Settings** screen with:

- **Board filter editor** (assignee, labels, issue type, sprint)
- **WIP limits editor** per column
- **Column status mapping editor** (each status must appear in only one column)

Why:

- Board filtering is now persisted and applied server-side.
- WIP limits now actively block invalid moves.
- Duplicate status mapping is rejected by API.

### 1.2 Workflow Settings (Manager/Admin)

Create or update a **Workflow Settings** screen with:

- status list with categories (`TODO`, `IN_PROGRESS`, `DONE`)
- transition editor

Validation in UI before submit:

- every status must have a valid category
- at least one `DONE` status category is required

### 1.3 Issue Details (All users with edit rights)

Add **Resolution** field behavior:

- required when moving issue into DONE-category status
- auto-clear in UI when reopening issue from DONE to active status

### 1.4 Sprint Management (Manager/Admin)

Update sprint flow screens:

- complete sprint modal with carry-over strategy:
  - `keep`
  - `backlog`
  - `next_sprint`
- optional **archive sprint** action
- optional sprint history/snapshot view (if exposed by UI)

---

## 2) Drag-and-Drop Flow (Frontend)

Use this flow for board moves:

1. user drags card
2. send reorder request with `columnId`, `position`, and `expectedUpdatedAt`
3. optimistic UI update
4. on success: accept server state
5. on failure: rollback and show mapped message

Important:

- `position` = target insert index (not rank value)
- rank is backend-managed string order key

---

## 3) API Contract Changes (Frontend must adopt)

### 3.1 Reorder API

`PATCH /v1/tasks/:id/reorder`

Body (updated):

```json
{
  "columnId": "<uuid>",
  "position": 2,
  "expectedUpdatedAt": "2026-04-14T18:22:00.000Z"
}
```

### 3.2 Rank API

`PATCH /v1/tasks/:id/rank`

Body (updated):

```json
{
  "rank": 2,
  "sprintId": "<uuid-or-null>",
  "expectedUpdatedAt": "2026-04-14T18:22:00.000Z"
}
```

### 3.3 Issue update/transition (resolution)

When moving issue to DONE-category status, provide resolution in payload:

```json
{
  "status": "done",
  "resolution": "Done"
}
```

When reopening from DONE to non-DONE, frontend should clear local resolution (backend also clears it).

### 3.4 Board update payload

Board update now supports:

- `boardFilter`
- `workflowV2`
- column `mappedStatusIds`

Use manager-only UI paths for these fields.

---

## 4) Error Mapping (Frontend UX)

Map codes to user-facing actions:

- `FORBIDDEN`
  - show permission/restriction message
  - common case: issue in completed sprint cannot be moved on board
- `INVALID_STATE_TRANSITION`
  - show “move not allowed by workflow”
- `VALIDATION_ERROR`
  - show details (WIP limit, missing resolution, invalid mapping)
- `CONFLICT`
  - show “Issue changed by another user. Refresh and retry.”
  - refetch board/issues automatically if possible

---

## 5) Recommended Frontend State Strategy

- Include `updatedAt` on issue card state and pass as `expectedUpdatedAt` for move/rank.
- Keep optimistic updates but always rollback on non-2xx.
- Refetch affected board columns after:
  - conflict
  - workflow settings change
  - board mapping/filter change
  - sprint completion

---

## 6) QA Scenarios (Must Pass)

1. Move card into DONE without resolution -> blocked with `VALIDATION_ERROR`.
2. Move card into WIP-limited full column -> blocked with `VALIDATION_ERROR`.
3. Two users move same card simultaneously -> one receives `CONFLICT`.
4. Same status mapped to two columns in one board config -> blocked with `VALIDATION_ERROR`.
5. Complete sprint with each carry-over mode -> output matches selected mode.
6. Reopen DONE issue -> resolution is cleared and status changes correctly.

---

## 7) Unified HR + Productivity + Monitoring System (End-to-End Blueprint)

This section defines a complete workflow that connects attendance, time tracking, task execution, productivity scoring, alerting, reporting, and KPI evaluation into one system.

### 7.1 Objective and scope

Build one connected operating model where employee actions from check-in to check-out generate:

- real-time productivity insights
- rule-based alerts and monitoring
- daily/weekly/monthly reports
- KPI-based performance evaluation for employee, manager, and HR views

### 7.2 End-to-end core workflow

#### Step 1: Check-in

Employee checks in manually or via location-verified flow.

Recorded fields:

- `userId`
- `checkInTime`
- `location` (optional)
- `deviceInfo` / `sessionId`

System actions:

- create `Attendance` row with status `checked_in`
- open a new `WorkSession` with `sessionStatus = active`
- start timeline engine (active/idle/break tracking)
- initialize productivity context for the day

#### Step 2: Work session tracking (timeline engine)

System continuously captures:

- **time segments:** active, idle, break
- **activity signals:** app usage, task actions, keyboard/mouse signals (if policy allows)
- **task linkage:** map effort to `taskId`, `ticketId`, `projectId`

Tracking output is stored as `ActivityLog` events and periodically rolled up into `WorkSession` aggregates.

#### Step 3: Productivity engine

Engine computes near real-time metrics:

- active ratio (`activeTime / trackedTime`)
- idle ratio
- focus time blocks
- task completion rate
- average task duration
- throughput (completed tasks per hour/day)

Output:

- `productivityScore` (0-100)
- derived indicators (efficiency, consistency, engagement)

#### Step 4: Alerts and monitoring

Rule engine evaluates attendance + activity + productivity events.

Examples:

- no activity for X minutes -> `IDLE_ALERT`
- check-in after policy threshold -> `LATE_CHECKIN_ALERT`
- low productivity score window -> `LOW_PRODUCTIVITY_ALERT`
- missing checkout after shift end -> `MISSED_CHECKOUT_ALERT`

Delivery channels:

- real-time in-app notification
- manager notification queue
- immutable audit log in `Alert`

#### Step 5: Check-out

Employee checks out (manual or system auto-checkout policy).

System actions:

- set `checkOutTime` in `Attendance`
- close `WorkSession`
- finalize totals (worked hours, idle time, break time)
- persist final daily `ProductivityRecord`

#### Step 6: Daily summary generation

Daily job creates a summary record/report with:

- total worked hours
- active vs idle vs break distribution
- completed tasks and time per task
- final productivity score
- triggered alerts count and severity

### 7.3 Module integration map (single data flow)

- check-in -> starts `WorkSession` and attendance status
- timeline engine -> feeds productivity and alert rules
- tasks/projects -> enrich effort context and productivity outcomes
- productivity outputs -> feed alerts + report facts + KPI datasets
- alert outcomes -> included in reports and behavioral KPIs
- reports -> become source for KPI rollups

### 7.4 Data model (core entities)

Required entities and purpose:

- `User`: employee and manager identity, org/team mapping
- `Attendance`: one row per workday/session boundary (`checkInTime`, `checkOutTime`, policy flags)
- `WorkSession`: computed session totals (`activeSeconds`, `idleSeconds`, `breakSeconds`)
- `ActivityLog`: event stream (heartbeat, app switch, task update, idle start/end)
- `Task`: project/task system item linked by `taskId`, `projectId`, `issueType`, `status`
- `ProductivityRecord`: periodic and final scores with metric components
- `Alert`: triggered monitoring rules with severity, status, resolution metadata
- `Report`: generated report snapshots (daily/weekly/monthly)
- `KPI`: dimensioned KPI outputs (`attendance`, `productivity`, `behavioral`)

Recommended relationships:

- `User 1..* Attendance`
- `Attendance 1..1 WorkSession` (or `1..*` if split sessions allowed)
- `WorkSession 1..* ActivityLog`
- `ActivityLog *..1 Task` (optional per event)
- `User 1..* ProductivityRecord`
- `User 1..* Alert`
- `User/Team/Org 1..* KPI`

### 7.5 Real-time vs batch processing model

**Real-time pipeline**

- ingest activity heartbeats/events
- evaluate alert rules continuously
- refresh productivity score windows (for live dashboard)

**Batch/scheduled jobs**

- end-of-day report generation
- weekly trend aggregation
- KPI recomputation and normalization
- compliance and overtime calculations

### 7.6 Validation and policy rules

Mandatory rules:

- cannot check out without active check-in
- prevent multiple active sessions per user
- validate shift boundaries and policy windows
- reject overlapping session intervals

Optional policy rules:

- auto-checkout after prolonged inactivity
- grace periods for late check-in
- role-based monitoring visibility and data redaction

### 7.7 KPI framework

#### Attendance KPIs

- on-time check-in rate
- absenteeism rate
- average worked hours vs expected hours
- overtime frequency

#### Productivity KPIs

- task completion rate
- average task cycle time
- focus time ratio
- average productivity score

#### Behavioral KPIs

- idle time percentage
- consistency score (day-to-day variance)
- engagement score (activity regularity + task interactions)

### 7.8 Suggested scoring formulas (implementation-ready)

Use weighted components (adjust by org policy):

- `activeRatio = activeSeconds / trackedSeconds`
- `focusRatio = focusSeconds / trackedSeconds`
- `completionRatio = completedTasks / plannedTasks` (clamped `0..1`)
- `idlePenalty = idleSeconds / trackedSeconds`

Example:

- `productivityScore = round(100 * (0.40*activeRatio + 0.25*focusRatio + 0.25*completionRatio + 0.10*(1-idlePenalty)))`

Keep each component and weight in config so HR can tune without code changes.

### 7.9 Reporting outputs by persona

Employee reports:

- daily timeline, attendance status, productivity trend
- completed work and focus/idle split

Manager reports:

- team productivity heatmap
- top performers / support-needed members
- alert burden and trend by team/project

HR reports:

- attendance compliance
- overtime and shift adherence
- policy exceptions and repeated violations

### 7.10 API/event contract guidance (for system consistency)

Recommended events:

- `attendance.checked_in`
- `attendance.checked_out`
- `session.activity_logged`
- `session.idle_started` / `session.idle_ended`
- `task.status_changed`
- `productivity.updated`
- `alert.triggered`
- `report.daily_generated`
- `kpi.calculated`

Each event should include:

- `eventId`, `eventType`, `occurredAt`, `userId`, `organizationId`
- domain payload
- `traceId` for cross-service observability

### 7.11 Operational and governance considerations

- keep policy and thresholds configurable per organization
- enforce least-privilege access to monitoring data
- keep immutable audit trails for alerts and policy actions
- separate raw event retention from aggregated analytics retention
- document privacy controls for keyboard/mouse monitoring where applicable

### 7.12 Final expected outcome

The platform produces a complete employee timeline:

- check-in -> active work tracking -> productivity updates -> alerts -> check-out -> daily summary -> KPI rollups

All modules stay connected through shared entities, common events, and consistent policy validation.

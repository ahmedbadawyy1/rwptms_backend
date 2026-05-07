# Projects API — Request & Response Models

Base path: **`/v1/projects`**. **Auth:** Bearer required for all.  
**Roles:** Create/update/archive/columns/members require **org_admin** or **manager** (archive and delete project require **org_admin**).

Use these request/response shapes in the frontend to type your API client and handle responses.

---

## Enums (use in frontend)

**Project status** (field `project.status` and list filter `?status=`):

| Enum | Value | Description |
|------|--------|-------------|
| `ProjectStatus.Active` | `'active'` | Default; project is active. |
| `ProjectStatus.Archived` | `'archived'` | Project is archived (also `isArchived: true`). |
| `ProjectStatus.Completed` | `'completed'` | Project marked completed. |

List filter accepts only **`active`** or **`archived`** (query param `status=active` \| `status=archived`).

**Project member role** (when adding a member):

| Enum | Value |
|------|--------|
| `ProjectMemberRole.Owner` | `'owner'` |
| `ProjectMemberRole.Contributor` | `'contributor'` |
| `ProjectMemberRole.Viewer` | `'viewer'` |

These are also in **`docs/api/frontend-types.ts`** as `ProjectStatus`, `ProjectListStatusFilter`, and `ProjectMemberRole`.

---

## Overview: what you can do

| Action | Method | Path | Description |
|--------|--------|------|-------------|
| **Create** project | POST | `/v1/projects` | Create a new project (and default columns). |
| **Preview** team members | POST | `/v1/projects/teams/members-preview` | Resolve members from selected teams for selection UI before save. |
| **List** projects | GET | `/v1/projects` | Paginated list for the org. |
| **Get** one project | GET | `/v1/projects/:id` | Full project details. |
| **Get** project overview | GET | `/v1/projects/:id/overview` | Professional one-call payload for overview page cards/sections. |
| **Get** project stats | GET | `/v1/projects/:id/stats` | Professional task KPIs for dashboard cards. |
| **Update** project | PATCH | `/v1/projects/:id` | Update name, description, dates, color, estimatedHours, etc. |
| **Change** owner and manager | PATCH | `/v1/projects/:id/ownership` | Update project owner and manager in one call. |
| **Update status / archive** | POST or DELETE | `/v1/projects/:id/archive` or `DELETE /v1/projects/:id` | Archive the project (sets it inactive). |
| **List** members | GET | `/v1/projects/:id/members` | Members of the project. |
| **Add** member | POST | `/v1/projects/:id/members` | Add a user to the project with a role. |
| **Remove** member | DELETE | `/v1/projects/:id/members/:memberUserId` | Remove a member. |
| **Exclude team member from auto-sync** | POST | `/v1/projects/:id/teams/:teamId/members/:memberUserId/exclude` | Keep user in team, but prevent future auto-add to this project from team sync. |
| **Remove auto-sync exclusion** | DELETE | `/v1/projects/:id/teams/:teamId/members/:memberUserId/exclude` | Re-enable future team-to-project auto-sync for this user. |
| **List auto-sync exclusions** | GET | `/v1/projects/:id/teams/exclusions` | List excluded users for all teams (or filter by `teamId`). |
| **Get Kanban** | GET | `/v1/projects/:id/kanban` | Board with columns and tasks per column. |
| **Create** column | POST | `/v1/projects/:id/columns` | Add a Kanban column. |
| **Update** column | PATCH | `/v1/projects/:id/columns/:columnId` | Rename column, color, or isDoneCol. |
| **Reorder** columns | PATCH | `/v1/projects/:id/columns/reorder` | Set new order of columns. |
| **Delete** column | DELETE | `/v1/projects/:id/columns/:columnId` | Remove a column. |

---

## 1. Create project

**POST** `/v1/projects`

**Request body:** Send only the fields you want; required: `name`.

```ts
{
  name: string;              // required, min 2 chars
  description?: string;
  startDate?: string;        // date, e.g. "2025-01-15"
  targetDate?: string;       // date
  teamIds?: string[];       // UUIDs of teams to link
  memberUserIds?: string[]; // selected users to add as project members
  excludedMemberUserIds?: string[]; // users to exclude from future team auto-sync
  managerUserId?: string;   // project manager
  color?: string;           // hex, e.g. "#3B82F6"
  estimatedHours?: number;
}
```

**Response:** `IApiResponse<Project>`

```ts
// Project shape (what you get in response.data)
{
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  status: string;           // e.g. "active"
  ownerId: string;
  startDate: string | null;
  targetDate: string | null;
  completedAt: string | null;
  estimatedHours: string | null;
  color: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  columns?: KanbanColumn[];  // on create, default columns are returned
}
```

**Frontend:** After create, use `response.data` as the new project; you can push it to your list or navigate to `/projects/${response.data.id}`.

---

## 1.1 Preview members for selected teams

**POST** `/v1/projects/teams/members-preview`

```ts
// request
{
  teamIds: string[];
}

// response.data
{
  teamIds: string[];
  teams: Array<{
    teamId: string;
    members: Array<{
      userId: string;
      email: string;
      firstName: string;
      lastName: string;
      selected: true;
    }>
  }>
}
```

Frontend flow:
- user selects team chips
- call preview endpoint
- render members with checkboxes
- send checked users via `memberUserIds`
- send unchecked via `excludedMemberUserIds`

---

## 2. List projects

**GET** `/v1/projects?page=1&limit=25&status=active&search=...`

**Query:**

| Param   | Type   | Description |
|---------|--------|-------------|
| `page`  | number | Default 1. |
| `limit` | number | Default 25, max 100. |
| `status` | `'active'` \| `'archived'` | Optional. Filter by active (non-archived) or archived projects. |
| `search` | string | Optional. Search in project name and description (case-insensitive). |

**Response:** `IApiResponse<Project[]>` with extended list meta.

```ts
{
  success: true,
  data: Array<Project & {
    memberCount?: number; // number of members in this project
    progress?: unknown;   // may be present depending on backend calculation
  }>,
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
    avgTeamSize: number;  // average memberCount for projects in current page
    activeProjects: number; // active projects in current filtered scope
    overdueTasks: number;   // overdue tasks across all projects in current filtered scope
  },
  request_id?: string
}
```

**Example response (actual values):**

```json
{
  "success": true,
  "data": [
    {
      "id": "6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f",
      "name": "Website Redesign",
      "status": "active",
      "memberCount": 6
    },
    {
      "id": "58f6a4af-88ad-4d30-954a-1517b40fd9f0",
      "name": "Mobile App",
      "status": "active",
      "memberCount": 4
    }
  ],
  "meta": {
    "page": 1,
    "limit": 25,
    "total": 2,
    "totalPages": 1,
    "hasNext": false,
    "hasPrev": false,
    "avgTeamSize": 5,
    "activeProjects": 2,
    "overdueTasks": 0
  }
}
```

List items may include a `progress` field (e.g. task counts) depending on the backend.  
**Frontend:** Store `data` and use `meta` for pagination and top-level KPIs. `avgTeamSize` is page-scoped (recomputed for the returned page), not global across all pages.
`overdueTasks` is aggregated across all projects in the current filtered scope (not just the current page rows).

---

## 3. Get one project

**GET** `/v1/projects/:id`

**Response:** `IApiResponse<Project>`

**Frontend:** Use `response.data` to show project details; handle 404 if the user has no access or project does not exist.

---

## 3.0 Get project overview (single-call UI payload)

**GET** `/v1/projects/:id/overview`

Use this endpoint for the full Overview page (top cards + details + task statistics) in one call.

```ts
{
  success: true,
  data: {
    id: string;
    name: string;
    summary: {
      members: number;
      estimatedHours: number | null;
      progressPct: number;
    };
    details: {
      startDate: string | null;
      targetDate: string | null;
      status: string;
    };
    taskStatistics: {
      total: number;
      done: number;
      overdue: number;
      managedTeams: number;
    };
    stats: ProjectStats; // same object from /:id/stats
  };
}
```

---

## 3.1 Get project stats (dashboard KPI endpoint)

**GET** `/v1/projects/:id/stats`

**Response:** `IApiResponse<ProjectStats>`

```ts
type ProjectStats = {
  totalCount: number;
  doneCount: number;
  overdueCount: number;
  progressPct: number;      // professional progress %, one decimal
  todoCount: number;
  inProgressCount: number;
  reviewCount: number;
  cancelledCount: number;
  completionPct: number;    // alias of progressPct (backward compatibility)
};
```

**Example response:**

```json
{
  "success": true,
  "data": {
    "totalCount": 24,
    "doneCount": 7,
    "overdueCount": 2,
    "progressPct": 29.2,
    "todoCount": 8,
    "inProgressCount": 6,
    "reviewCount": 3,
    "cancelledCount": 0,
    "completionPct": 29.2
  }
}
```

**Professional frontend handling:**
- Use this endpoint for project cards/summary widgets instead of recomputing from task list on client.
- Render `progressPct` directly for progress bars and KPI chips (keep one decimal).
- Treat `overdueCount > 0` as warning state (orange/red accent + tooltip).
- Keep fallback: if `progressPct` is missing in old environments, use `completionPct`.
- Display empty-safe labels: when `totalCount === 0`, show `0%` and "No tasks yet".
- Access scope: org_admin/super_admin can read any org project; manager/employee can read only projects where they are members.

---

## 4. Update project (name, description, status, dates, color, etc.)

**PATCH** `/v1/projects/:id`

Send **only the fields you want to change**. Omitted fields are left unchanged.

**Request body:**

```ts
{
  name?: string;            // min 2 chars
  description?: string;
  status?: 'active' | 'archived' | 'completed';  // updates status; active/archived also sync isArchived
  startDate?: string;       // date
  targetDate?: string;       // date
  teamIds?: string[];       // UUIDs
  memberUserIds?: string[]; // selected members to keep/add
  excludedMemberUserIds?: string[]; // excluded from future auto-sync
  managerUserId?: string;   // project manager
  ownerUserId?: string;     // project owner (defaults creator on create)
  color?: string;           // hex
  estimatedHours?: number;
  isArchived?: boolean;     // true → status archived, false → status active
}
```

**How to update status:**
- Set **`status: 'active'`** → project becomes active, `isArchived: false`.
- Set **`status: 'archived'`** → project becomes archived, `isArchived: true`.
- Set **`status: 'completed'`** → only the status field changes (e.g. for “done” projects).
- Or set **`isArchived: true`** / **`isArchived: false`** — backend keeps `status` in sync.

**Response:** `IApiResponse<Project>` — full updated project.

**Frontend:** Replace the project in state with `response.data`, or merge: `setProject(prev => ({ ...prev, ...response.data }))`.

---

## 4.1 Change owner and manager

**PATCH** `/v1/projects/:id/ownership`

```ts
{
  ownerUserId: string;
  managerUserId: string;
}
```

This updates:
- owner (`createdBy`)
- manager (`leadId`)

And ensures both are project members with suitable roles.

---

## 5. Update project status / Archive project

The project has a **status** (e.g. `"active"`) and an **isArchived** flag. To mark a project as archived (inactive):

- **POST** `/v1/projects/:id/archive`  
  **or**
- **DELETE** `/v1/projects/:id`

Both set the project to archived. **No request body.**  
**Role:** org_admin only.

**Response:** `IApiResponse<Project>` — same project with `isArchived: true` (and status may reflect archived).

**Frontend:** After archive, remove the project from the active list or set `project.isArchived = true` and filter archived projects in the UI. To “update status” in the sense of archiving, call one of these two endpoints; there is no separate “status” field in the gateway PATCH body today.

---

## 6. List project members

**GET** `/v1/projects/:id/members`

**Query:** Optional pagination if the backend supports it (e.g. `page`, `limit`).

**Response:** `IApiResponse<ProjectMember[]>` (or paginated with `meta`)

```ts
// ProjectMember shape
{
  id?: string;
  projectId: string;
  userId: string;
  role: 'owner' | 'contributor' | 'viewer';
  user?: { id, email, firstName, lastName };  // if expanded
}
```

**Frontend:** Use `response.data` for the members list (table or avatars). Use `meta` if present for pagination.

---

## 7. Add project member

**POST** `/v1/projects/:id/members`

**Request body:**

```ts
{
  userId: string;   // UUID of the user to add
  role: 'owner' | 'contributor' | 'viewer';
}
```

**Response:** `IApiResponse<ProjectMember>`

**Frontend:** Append `response.data` to your members list or refetch the list.

---

## 8. Remove project member

**DELETE** `/v1/projects/:id/members/:memberUserId`

- **:id** — project UUID  
- **:memberUserId** — UUID of the user to remove (not the current user’s id necessarily).

**No request body.**

**Response:** `IApiResponse<{ deleted?: boolean }>` or similar success payload.

**Frontend:** Remove the user from your local members list (filter out `memberUserId`) or refetch the list.

---

## 8.1 Team member auto-sync exclusion (professional control)

When teams are assigned to projects, new team members are auto-added to project members.  
Use exclusion endpoints when you need an exception for one user.

- **POST** `/v1/projects/:id/teams/:teamId/members/:memberUserId/exclude`
  - Adds an exclusion rule for that project+team+user.
  - Future `team.member_added` sync will skip this user for this project.
- **DELETE** `/v1/projects/:id/teams/:teamId/members/:memberUserId/exclude`
  - Removes that exclusion rule and re-enables future auto-sync.
- **GET** `/v1/projects/:id/teams/exclusions?teamId=<optional-team-id>`
  - Returns current exclusions to render edit-state checkboxes.

Notes:
- This controls **future auto-sync only**.
- If you also want to remove a currently assigned project member, call:
  - `DELETE /v1/projects/:id/members/:memberUserId`

---

## 9. Get Kanban board

**GET** `/v1/projects/:id/kanban`

**Response:** `IApiResponse<KanbanBoard>`

```ts
// KanbanBoard shape (typical)
{
  columns: KanbanColumn[];
  tasksByColumn?: Record<string, Task[]>;  // key = columnId
  // or tasks embedded in columns, depending on backend
}

// KanbanColumn
{
  id: string;
  projectId: string;
  name: string;
  position: number;
  color: string | null;
  isDoneCol: boolean;
}

// Task (minimal for Kanban)
{
  id: string;
  projectId: string;
  columnId: string;
  title: string;
  status: string;
  priority?: string;
  assigneeId?: string;
  dueDate?: string;
  order?: number;
  // ... other task fields
}
```

**Frontend:** Use `response.data.columns` for column headers and `response.data.tasksByColumn` (or equivalent) to render tasks per column. Re-fetch after drag-and-drop or task updates.

---

## 10. Create column

**POST** `/v1/projects/:id/columns`

**Request body:**

```ts
{
  name: string;      // required, min 1 char
  color?: string;    // hex
  position?: number; // order (backend may use "order" or "position")
}
```

**Response:** `IApiResponse<KanbanColumn>`

**Frontend:** Append `response.data` to `columns` or refetch the Kanban board.

---

## 11. Update column

**PATCH** `/v1/projects/:id/columns/:columnId`

Send only the fields you want to change.

**Request body:**

```ts
{
  name?: string;     // min 1 char
  color?: string;    // hex
  isDoneCol?: boolean;  // mark as "Done" column
}
```

**Response:** `IApiResponse<KanbanColumn>`

**Frontend:** Replace the column in state with `response.data` or merge into the column list.

---

## 12. Reorder columns

**PATCH** `/v1/projects/:id/columns/reorder`

**Request body:**

```ts
{
  columnIds: string[];  // full ordered list of column UUIDs
}
```

**Response:** `IApiResponse<KanbanColumn[]>` — columns in the new order.

**Frontend:** After drag-and-drop, send the new order as `columnIds`; then set your local `columns` to `response.data`.

---

## 13. Delete column

**DELETE** `/v1/projects/:id/columns/:columnId`

**No request body.**

**Response:** `IApiResponse<{ deleted?: boolean }>` or similar.

**Frontend:** Remove the column from state by `columnId` or refetch the Kanban board. Handle tasks that were in that column (backend may move them or prevent delete if not empty).

---

## Summary: request vs response (frontend handling)

| Operation | Request | Response | Frontend use |
|-----------|---------|----------|--------------|
| Create project | Body: name + optional fields | `data`: Project (with columns) | Add to list, go to project page |
| List projects | Query: page, limit | `data`: Project[], `meta`: pagination | Table/list + pagination |
| Get project | — | `data`: Project | Detail view |
| Update project | Body: partial fields | `data`: Project | Replace/merge in state |
| Archive | No body | `data`: Project (archived) | Remove from active or set isArchived |
| List members | — | `data`: ProjectMember[] | Members list |
| Add member | Body: userId, role | `data`: ProjectMember | Append to list |
| Remove member | — | success | Remove memberUserId from list |
| Get Kanban | — | `data`: { columns, tasksByColumn } | Board UI |
| Create column | Body: name, color?, position? | `data`: KanbanColumn | Append column |
| Update column | Body: name?, color?, isDoneCol? | `data`: KanbanColumn | Replace column in state |
| Reorder columns | Body: columnIds[] | `data`: KanbanColumn[] | Set columns order |
| Delete column | — | success | Remove column from state |

All success responses use `IApiResponse<T>`: check `response.success === true` and use `response.data`; on error use `response.error` (see [00-common-types.md](./00-common-types.md)).

---

## 13.1 Frontend flow for new project-assignment endpoints

Use this sequence in Create/Edit Project screens for a professional UX.

### A) Team preview + selectable members

1. User selects one or more team chips.
2. Call **`POST /v1/projects/teams/members-preview`** with `teamIds`.
3. Render returned members with checkbox default `checked = true`.
4. Build payload:
   - `memberUserIds` = checked users
   - `excludedMemberUserIds` = unchecked users

### B) Save project (create or edit)

Send these fields in create/update payload:

```ts
{
  name: string;
  description?: string;
  estimatedHours?: number;
  startDate?: string;
  targetDate?: string;
  teamIds?: string[];
  memberUserIds?: string[];
  excludedMemberUserIds?: string[];
  managerUserId?: string;
  ownerUserId?: string; // update only
  color?: string;
}
```

Frontend notes:
- Keep `teamIds` as the source of team linkage.
- Use `memberUserIds` for explicit add.
- Use `excludedMemberUserIds` for opt-out from future team auto-sync.

### C) Owner/manager management

- Use **`PATCH /v1/projects/:id/ownership`** to change owner + manager:
  - `ownerUserId`
  - `managerUserId`

Recommended UI:
- Owner selector
- Manager selector
- Save button triggers `:id/ownership` endpoint

### D) Exclusions in edit mode

- Load existing exclusions via **`GET /v1/projects/:id/teams/exclusions?teamId=<optional>`**.
- Merge these exclusions into checkbox state:
  - excluded user => unchecked + "Excluded" badge
- To toggle one user exclusion directly:
  - add exclusion: `POST /v1/projects/:id/teams/:teamId/members/:memberUserId/exclude`
  - remove exclusion: `DELETE /v1/projects/:id/teams/:teamId/members/:memberUserId/exclude`

### E) Overview page data binding

- Use **`GET /v1/projects/:id/overview`** for one-call overview UI.
- Use **`GET /v1/projects/:id/stats`** for task KPI refresh (if needed separately).

Suggested mapping:
- Members card -> `data.summary.members`
- Estimated hours card -> `data.summary.estimatedHours`
- Progress card -> `data.summary.progressPct`
- Details block -> `data.details.startDate`, `data.details.targetDate`, `data.details.status`
- Task stats block -> `data.taskStatistics.total`, `done`, `overdue`, `managedTeams`

---

## 14. Real-time collaboration (Socket.io, ws-gateway)

Connect to the WebSocket URL (see `RWPTMS_WS_URL`) with the same Bearer token in `auth.token`. For project routes (`/projects/:projectId/...`), join the project room so you receive issue and sprint events.

**Client → server**

| Event | Payload | Effect |
|-------|---------|--------|
| `project:join` | `{ projectId: string }` | `socket.join('project:' + projectId)` |
| `project:leave` | `{ projectId: string }` | Leave that room |

**Server → client** (broadcast to room `project:{projectId}`)

| Event | When | Typical React Query action |
|-------|------|------------------------------|
| `issue:created` | New issue | Invalidate `['issues', projectId]` (or append) |
| `issue:updated` | Fields / status changed | Patch issue in cache by `issueId` |
| `issue:deleted` | Issue archived | Remove from cache / invalidate list |
| `issue:commented` | New comment | Invalidate thread or issue detail |
| `issue:ranked` | `{ issueId, newRank, sprintId }` | Update `rank` on that issue → board reorders |
| `sprint:started` | Sprint started | Invalidate sprints / board |
| `sprint:completed` | Sprint completed | Same |

**Example (React):** in `ProjectLayout` (or a hook used by it), on mount `socket.emit('project:join', { projectId })`, on unmount `project:leave`. Subscribe once with `socket.on('issue:updated', ...)` etc., and call `queryClient.setQueryData` / `invalidateQueries` as above.

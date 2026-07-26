# Subtasks — Portal Frontend Handoff

**Audience:** Portal engineers (`rwptms-portal`)  
**Goal:** Handle subtasks the **professional** way (cleaner than classic Jira Create → Sub-task)  
**Backend:** `task-svc` + gateway `/v1/tasks`  
**Related:** [08-PM-PHASE-0-1-PORTAL-HANDOFF.md](./08-PM-PHASE-0-1-PORTAL-HANDOFF.md) · [09-PM-PHASE-2-PORTAL-HANDOFF.md](./09-PM-PHASE-2-PORTAL-HANDOFF.md)

| | |
|--|--|
| **API plane** | Gateway `/v1/*` |
| **Envelope** | `{ success: true, data, meta?, request_id? }` |

---

## 1. Product rule (binding)

**Subtasks are created inside a parent work item — never as a top-level type on the global Create Task form.**

```text
Epic                    ← initiative (Roadmap)
 └── Story / Task / Bug ← board / backlog / sprint work
      └── Subtask       ← checklist under that parent only
```

| Concept | Field | Meaning |
|---------|-------|---------|
| Initiative | `epicId` | Which epic this work belongs to |
| Parent work item | `parentId` / API `parentTaskId` | Owner of the subtask |
| Type | `issueType: 'subtask'` | Marks the issue as a subtask |

This is **better than Jira** when Jira lets users pick “Sub-task” from Create Issue and then hunt for a parent. Taskio: parent is already open → **Add subtask**.

---

## 2. Hierarchy rules (backend already enforces)

Portal must mirror these in UI (disable invalid options; don’t rely only on API errors).

| Rule | UI behavior |
|------|-------------|
| Subtask **requires** `parentTaskId` | No create without parent |
| Parent **must** be story / task / bug | “Add subtask” only on those types |
| Parent **cannot** be an Epic | No Add subtask on epic |
| Parent **cannot** be another Subtask | **One level only** (backend rejects nest) |
| Epic **cannot** be a subtask | Never offer convert Epic → Subtask |
| Epic **cannot** nest under another epic | Hide epic picker when type = epic |
| Same project only | Parent must be in current project |
| Subtask **inherits parent sprint** | Don’t show independent sprint picker on create (or show read-only) |
| Subtask **inherits parent `epicId`** if omitted | Still send `epicId` when UI has it |
| Story points roll-up **excludes** subtasks | Don’t expect subtask points in epic `storyPointsSum` |

API errors (toast + fix form):

- `Subtask requires parentTaskId`
- `Epic cannot be assigned as subtask parent`
- `Subtask cannot be nested under another subtask; parent must be a story, task, or bug`
- `Subtask parent must be a story, task, or bug`
- `Epic cannot be created as subtask`
- `Subtask parent must belong to same project`

---

## 3. Create flows

### 3.1 Correct — from parent panel (primary)

1. User opens **Story / Task / Bug** detail (drawer or page).
2. Section **Subtasks** → button **Add subtask**.
3. Inline row or small modal: title (required), assignee (optional), due date (optional).
4. Submit:

```http
POST /v1/tasks
```

```json
{
  "projectId": "<current-project-id>",
  "issueType": "subtask",
  "parentTaskId": "<parent-issue-id>",
  "title": "Write unit tests",
  "assigneeId": "<optional>",
  "dueDate": "2026-08-01",
  "startDate": "2026-07-28",
  "priority": "Medium"
}
```

**Also send (recommended):**

```json
{
  "epicId": "<parent.epicId if present>"
}
```

Sprint is set by the server from the parent — do not send a conflicting `sprintId` unless you intentionally override later via update.

5. On success: append to parent’s subtask list; invalidate `['tasks', parentId]`, board/backlog, and Gantt schedule query keys.

### 3.2 Wrong — global Create Task

On **New work** / create modal type dropdown:

| Offer | Do not offer as primary |
|-------|-------------------------|
| Epic, Story, Task, Bug | **Subtask** |

If you must keep Subtask in the list for power users:

- Force a **Parent** required picker (story/task/bug only).
- Prefer hiding it and linking: “Open a task → Add subtask”.

### 3.3 Convert existing issue → subtask

```http
PATCH /v1/tasks/:id
```

```json
{
  "issueType": "subtask",
  "parentTaskId": "<parent-uuid>"
}
```

Only allow if current type is story/task/bug (not epic). Confirm with user (moves under parent, sprint may change).

### 3.4 Promote subtask → task

```json
{
  "issueType": "task",
  "parentTaskId": null
}
```

Keep `epicId` if still relevant.

---

## 4. Read / list UI

### Parent detail — Subtasks section

```
Subtasks                    [+ Add subtask]
☑ SOFTWERS-12  Unit tests      @Ahmed   Done
☐ SOFTWERS-13  API contract    Unassigned
```

- Load children: filter list by `parentId` / `parentTaskId` **or** use list endpoint with parent filter if portal client supports it.
- Checkbox / status change → existing status transition API.
- Click opens subtask panel (or inline expand).

### Board / backlog

- Default: **do not** show subtasks as top-level cards (noise).
- Show badge on parent: `3/5 subtasks`.
- Optional toggle: “Show subtasks on board” for power users.
- Backlog: nest under parent (indent) or hide behind expand.

### Epics hub / Roadmap

- **Do not** list subtasks on Roadmap.
- Epic children = stories/tasks/bugs (`epicId`), not subtasks-as-initiatives.

### Gantt (`GET /v1/tasks/schedule`)

- Use **`tree`**: epic → work items → **subtasks** nested via `parentId`.
- Subtask bars inherit hierarchy; progress rolls up with story-point weighting on parents.

---

## 5. TypeScript contracts

```typescript
type IssueType = 'epic' | 'story' | 'task' | 'bug' | 'subtask';

interface Task {
  id: string;
  key: string;
  title: string;
  projectId: string;
  issueType: IssueType;
  /** Initiative link */
  epicId: string | null;
  /** Subtask parent (API often exposes as parentTaskId on write; parentId on entity) */
  parentId?: string | null;
  parentTaskId?: string | null;
  sprintId: string | null;
  status: string;
  assigneeId: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  storyPoints?: number | null;
}

type CreateSubtaskInput = {
  projectId: string;
  parentTaskId: string;
  title: string;
  issueType: 'subtask';
  epicId?: string | null;
  assigneeId?: string | null;
  dueDate?: string | null;
  startDate?: string | null;
  priority?: string;
};
```

Helpers:

```typescript
function canHaveSubtasks(issue: Task): boolean {
  return ['story', 'task', 'bug'].includes(issue.issueType);
}

function isSubtask(issue: Task): boolean {
  return issue.issueType === 'subtask';
}

function parentIdOf(issue: Task): string | null {
  return issue.parentTaskId ?? issue.parentId ?? null;
}
```

---

## 6. Query keys / cache

```ts
['tasks', parentId]                    // parent detail
['tasks', parentId, 'subtasks']        // children list if separate
['projects', projectId, 'board']
['projects', projectId, 'backlog']
['tasks', 'schedule', { projectId }]   // Gantt tree
['projects', projectId, 'epics']       // roll-up (subtasks excluded from points)
```

After create/update/delete subtask → invalidate parent + board/backlog + schedule.

---

## 7. Screen checklist (DoD)

- [ ] Global Create modal: **no** Subtask as default type (or gated with required parent)
- [ ] Parent detail: **Add subtask** → POST with `issueType: 'subtask'` + `parentTaskId`
- [ ] Copy `epicId` from parent when present
- [ ] Epic detail: no “Add subtask” (only add stories/tasks under epic via `epicId`)
- [ ] Board: subtasks not top-level by default; parent shows completion badge
- [ ] Roadmap: no subtasks
- [ ] Gantt: nested under parent in `tree`
- [ ] Convert / promote flows with confirm dialogs
- [ ] API validation errors mapped to friendly copy
- [ ] `tsc --noEmit` clean

---

## 8. Do / Don’t

| Do | Don’t |
|----|-------|
| Create subtasks from parent panel | Put Subtask as first-class Create type without parent |
| Nest under story/task/bug | Use Epic as `parentTaskId` |
| Hide subtasks from Roadmap | Mix subtasks into epic timeline lanes |
| Show sprint as inherited | Make users pick a different sprint on create (unless expert override) |
| Use Gantt `tree` for nesting | Flatten all subtasks as peers of epics |

---

## 9. Why this is better than Jira

1. **No orphan subtasks** — parent context is mandatory in the happy path.  
2. **Clear mental model** — Epic = initiative; Story/Task = work; Subtask = breakdown.  
3. **Roadmap stays strategic** — subtasks never pollute high-level planning.  
4. **Gantt stays executable** — hierarchy matches how people actually deliver.

---

## 10. Quick API reference

| Action | Method | Path | Body highlights |
|--------|--------|------|-----------------|
| Create subtask | `POST` | `/v1/tasks` | `issueType: 'subtask'`, `parentTaskId`, `title`, `projectId` |
| Update / convert | `PATCH` | `/v1/tasks/:id` | `issueType`, `parentTaskId` |
| Get parent | `GET` | `/v1/tasks/:id` | Includes `issueType`, `epicId`, `parentTaskId` / `parentId` |
| Gantt tree | `GET` | `/v1/tasks/schedule?projectId=` | Use `data.tree` |

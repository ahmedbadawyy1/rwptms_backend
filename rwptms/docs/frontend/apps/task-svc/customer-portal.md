# task-svc — Customer SaaS Portal

**Gateway:** `/v1/tasks`  
**Entitlement:** `core.pm`

---

## 1. Permission model

Task mutations use **project capabilities** (not just org role). Pre-check in UI; API is authoritative.

| Capability | UI |
|------------|-----|
| `issue:create` | "New task" button |
| `issue:edit_own` | Edit if assignee/reporter/creator |
| `issue:edit_any` | Edit any task |
| `issue:transition` | Drag Kanban card |
| `issue:delete_any` | Delete button |
| `comment:add` | Comment box |
| `time:log` | Timer + worklog |

---

## 2. Pages & routes

| Route | Description |
|-------|-------------|
| `/employee/tasks` | My assigned tasks |
| `/projects/:id/board` | Kanban board |
| `/projects/:id/list` | Table view |
| `/projects/:id/schedule` | Gantt/calendar (`GET /tasks/schedule`) |
| `/tasks/:id` | Detail drawer or full page |

---

## 3. API reference

| Method | Path | Notes |
|--------|------|-------|
| GET | `/tasks` | List with filters |
| GET | `/tasks/search` | Search within org |
| GET | `/tasks/schedule` | `projectId`, date range |
| GET | `/tasks/stats` | Dashboard widgets |
| GET | `/tasks/sprint-stats` | Sprint burndown |
| GET | `/tasks/archived` | Archived list |
| POST | `/tasks` | Create |
| POST | `/tasks/bulk` | Bulk create |
| GET | `/tasks/:id` | Detail |
| PATCH | `/tasks/:id` | Update |
| PATCH | `/tasks/:id/update` | Alternate path |
| PATCH | `/tasks/:id/status` | Status only |
| PATCH | `/tasks/:id/transition` | Workflow transition |
| PATCH | `/tasks/:id/rank` | Priority rank |
| PATCH | `/tasks/:id/reorder` | Kanban position |
| PATCH | `/tasks/:id/position` | Board position |
| PATCH | `/tasks/:id/assignee` | Reassign |
| DELETE | `/tasks/:id` | Delete |
| POST | `/tasks/:id/archive` | manager+ |
| POST | `/tasks/:id/unarchive` | manager+ |
| POST | `/tasks/:id/recurrence` | manager+ |
| GET | `/tasks/:id/activity` | Activity feed |
| GET | `/tasks/:id/history` | Change log |
| POST | `/tasks/:id/comments` | Add comment |
| PATCH/DELETE | `/tasks/:id/comments/:commentId` | Edit/delete |
| POST | `/tasks/:id/worklogs` | Log time |
| GET | `/tasks/:id/worklogs` | List worklogs |
| POST/DELETE | `/tasks/:id/dependencies` | Dependencies |
| POST | `/tasks/:id/attachments` | Upload |
| GET | `/tasks/:id/attachments/:id/download` | Download |
| DELETE | `/tasks/:id/attachments/:id` | Remove |
| POST/DELETE | `/tasks/:id/watchers` | Watchers |
| POST/DELETE | `/tasks/:id/links` | Linked tasks |

---

## 4. Kanban board implementation

```
┌─────────┬─────────┬─────────┬─────────┐
│ To Do   │ Progress│ Review  │ Done    │
├─────────┼─────────┼─────────┼─────────┤
│ Card    │ Card    │         │ Card    │
│ PROJ-1  │ PROJ-4  │         │ PROJ-2  │
└─────────┴─────────┴─────────┴─────────┘
```

1. Load columns from `GET /projects/:id/kanban` or board endpoint.
2. Cards from kanban payload or `GET /tasks?projectId=&columnId=`.
3. On drag end: `PATCH /tasks/:id/reorder` with `{ columnId, position }`.
4. On column change: `PATCH /tasks/:id/transition` with `{ toStatus }`.
5. Subscribe to `task.updated` on WebSocket for multi-user sync.

Use **@dnd-kit** or similar; optimistic UI with rollback on 403.

---

## 5. Task detail drawer

Tabs:
- **Details** — title, description, assignee, priority, due date, custom fields
- **Comments** — threaded list + composer
- **Worklogs** — table + timer widget
- **History** — audit of changes
- **Dependencies** — blocker/blocked-by graph
- **Attachments** — file list

---

## 6. Timer integration

Link to time-svc timer endpoints if exposed on task routes, or `POST /tasks/:id/worklogs` on stop.

See [api/24-task-timer-start-pause-resume-stop.md](../../../api/24-task-timer-start-pause-resume-stop.md).

---

## 7. Custom fields on tasks

Load definitions: `GET /projects/:id/fields`  
Submit on create/update: `customFields: { fieldKey: value }` in task body.

---

## 8. Checklist

- [ ] Task list + filters
- [ ] Kanban with drag-drop
- [ ] Task detail drawer
- [ ] Comments CRUD
- [ ] Worklogs + timer
- [ ] Schedule/Gantt view
- [ ] Recurrence dialog (manager+)
- [ ] 403 handling for capability denials
- [ ] WS live updates

**Deep dive:** [api/04-tasks.md](../../../api/04-tasks.md) · [api/22-tasks-kanban-frontend.md](../../../api/22-tasks-kanban-frontend.md)

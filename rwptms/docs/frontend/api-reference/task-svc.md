# task-svc — API Reference

Gateway path: **`/v1/tasks`** (issues, comments, worklogs, attachments, dependencies)
Auth: Bearer workspace JWT. Task mutations require project capability (backend enforces).
Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/04-tasks.md](../../api/04-tasks.md) · [Kanban](../../api/22-tasks-kanban-frontend.md) · [timer](../../api/24-task-timer-start-pause-resume-stop.md)

Role legend: **M** = `manager`|`org_admin`

---

## Read / list

### GET `/tasks`
| **Query** | `projectId` (req), `page?`, `limit?`, `status?`, `assigneeId?`, `sprintId?`, `search?` |
| **Response `data`** | `{ items: Task[], total, page, limit }` |

```typescript
Task: {
  id, projectId, key, title, description?, status, priority?,
  assigneeId?: string|null, reporterId?, storyPoints?, sprintId?: string|null,
  dueDate?: string|null, rank?, createdAt, updatedAt
}
```

### GET `/tasks/stats`
| **Query** | `userId?`, `startDate?`, `endDate?` |
| **Response `data`** | Assigned-to KPIs `{ open, inProgress, done, overdue, ... }` |

### GET `/tasks/sprint-stats`
| **Query** | `sprintId` | **Response `data`** | `{ totalPoints, completedPoints, completedCount, ... }` |

### GET `/tasks/archived`
| **Query** | `projectId` | **Response `data`** | `{ items: Task[] }` |

### GET `/tasks/schedule`
| **Query** | `projectId`, `startDate`, `endDate` | **Response `data`** | Gantt/calendar items |

### GET `/tasks/search`
| **Query** | `q` (RWQL), `projectId?` | **Response `data`** | `{ items: Task[] }` |

### GET `/tasks/:id`
| **Response `data`** | Task + comments + attachment metadata |

### GET `/tasks/:id/activity`  · audit log
### GET `/tasks/:id/history`  · field change history

---

## Create / update

### POST `/tasks`
| **Body** (`CreateTaskDto`) | `{ projectId, title, description?, status?, priority?, assigneeId?, sprintId?, storyPoints?, dueDate? }` |
| **Response `data`** | Created task |

### POST `/tasks/bulk`
| **Body** | `{ ids: string[], patch: { assigneeId?, status?, sprintId? } }` |
| **Response `data`** | `{ updated: number }` |

### PATCH `/tasks/:id` · PUT `/tasks/:id` (+ `/:id/update` aliases)
| **Body** (`UpdateTaskDto`) | Partial task fields |
| **Response `data`** | Updated task |

### PATCH `/tasks/:id/status`
| **Body** | `{ status }` |
| **Response `data`** | Updated task |

### PATCH `/tasks/:id/rank`
| **Body** | `{ rank, sprintId? }` — backlog ↔ sprint |

### PATCH `/tasks/:id/reorder` (alias `/position`)
| **Body** | `{ status, rank }` — Kanban drag-drop |

### PATCH `/tasks/:id/assignee`
| **Body** | `{ assigneeId: string|null }` |

---

## Lifecycle · **M**

| Method | Path | Body | Result |
|--------|------|------|--------|
| DELETE | `/tasks/:id` | — | Archive |
| POST | `/tasks/:id/archive` | — | Archive (alias) |
| POST | `/tasks/:id/unarchive` | — | Restore |
| POST | `/tasks/:id/recurrence` | `{ rule: {...}\|null }` | Set/clear recurrence |

---

## Comments

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/tasks/:id/comments` | `{ body }` | Comment |
| PATCH/PUT | `/tasks/:id/comments/:commentId` | `{ body }` | Updated comment (own) |
| DELETE | `/tasks/:id/comments/:commentId` | — | `{ deleted: true }` |

---

## Attachments

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/tasks/:id/attachments` | multipart `file` | Attachment metadata |
| GET | `/tasks/:id/attachments/:attachId/download` | — | file stream |
| DELETE | `/tasks/:id/attachments/:attachId` | — | `{ removed: true }` |

---

## Worklogs, watchers, dependencies, links

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/tasks/:id/worklogs` | `{ minutes, startedAt?, note? }` | Worklog |
| GET | `/tasks/:id/worklogs` | — | `Worklog[]` |
| POST | `/tasks/:id/watchers` | `{ userId }` | Watcher |
| DELETE | `/tasks/:id/watchers/:watchUserId` | — | `{ removed }` |
| POST | `/tasks/:id/dependencies` | `{ dependsOnId, type? }` | Dependency |
| DELETE | `/tasks/:id/dependencies/:depId` | — | `{ removed }` |
| POST | `/tasks/:id/links` | `{ targetId, linkType }` | Link |
| DELETE | `/tasks/:id/links/:linkId` | — | `{ removed }` |

---

## Frontend

- [../apps/task-svc/customer-portal.md](../apps/task-svc/customer-portal.md)
- Timer endpoints live in [time-svc.md](./time-svc.md) (`/v1/time/task-timer/*`)

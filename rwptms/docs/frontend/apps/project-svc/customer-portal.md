# project-svc — Customer SaaS Portal

**Gateway:** `/v1/projects`  
**Entitlement:** `core.pm` (required), `pm.scrum` (sprints)

---

## 1. Visibility rules

| Org role | Project list |
|----------|--------------|
| `org_admin` | All org projects |
| `manager` | All org projects |
| `employee` | Only `project_members` rows |

**Do not client-filter** — `GET /projects` already scopes.

### Project member roles (in-project)

| Role | UI access |
|------|-----------|
| `admin` | Settings, members, fields, automations, delete |
| `manager` | Sprints, board config, versions |
| `developer` | Tasks, no settings tabs |
| `viewer` | Read-only |

---

## 2. Pages to build

| Route | Role | Description |
|-------|------|-------------|
| `/admin/projects` | manager+ | Grid/list + create |
| `/admin/projects/new` | manager+ | Create form + template picker |
| `/projects/:id` | member | Overview hub |
| `/projects/:id/board` | member | Kanban (links task-svc) |
| `/projects/:id/backlog` | member | Sprint backlog |
| `/projects/:id/sprints` | manager+ | Sprint list |
| `/projects/:id/settings` | proj admin | General, workflow |
| `/projects/:id/members` | proj admin | Member table |
| `/projects/:id/fields` | manager+ | Custom field builder |
| `/projects/:id/automations` | manager+ | Rule list |
| `/projects/:id/versions` | manager+ | Release versions |

---

## 3. API reference

| Method | Path | Role |
|--------|------|------|
| GET | `/projects` | member |
| POST | `/projects` | manager+ |
| GET | `/projects/templates` | manager+ |
| POST | `/projects/from-template` | manager+ |
| POST | `/projects/teams/members-preview` | manager+ |
| GET | `/projects/:id` | member |
| GET | `/projects/:id/overview` | member |
| GET | `/projects/:id/stats` | member |
| PATCH | `/projects/:id` | manager+ / proj admin |
| PATCH | `/projects/:id/ownership` | manager+ |
| POST | `/projects/:id/archive` | manager+ |
| POST | `/projects/:id/unarchive` | manager+ |
| DELETE | `/projects/:id` | org_admin / proj admin |
| GET | `/projects/:id/members` | member |
| POST | `/projects/:id/members` | proj admin |
| DELETE | `/projects/:id/members/:userId` | proj admin |
| GET | `/projects/:id/board` | member |
| PUT | `/projects/:id/board` | proj manager+ |
| GET | `/projects/:id/kanban` | member |
| POST/PATCH/DELETE | `/projects/:id/columns` | proj manager+ |
| PATCH | `/projects/:id/columns/reorder` | proj manager+ |
| GET/POST | `/projects/:id/sprints` | manager+ · `pm.scrum` |
| POST | `/projects/sprints/:id/start` | manager+ |
| POST | `/projects/sprints/:id/complete` | manager+ |
| GET | `/projects/:id/epics` | `pm.epics` |
| GET/POST | `/projects/:id/versions` | manager+ |
| GET/POST/PATCH/DELETE | `/projects/:id/fields` | manager+ |
| POST/DELETE | `/projects/:id/automations` | manager+ |
| POST/DELETE | `/projects/:id/teams/.../exclude` | manager+ |

---

## 4. Key UI flows

### Create project wizard

1. Name, description, type (scrum/kanban)
2. Optional: pick template → `POST /from-template`
3. Add teams → `members-preview` for headcount
4. Assign manager, members
5. `POST /projects` → redirect to `/projects/:id`

### Board settings

- Column editor: name, color, mapped statuses, WIP limit
- `PUT /projects/:id/board` with full column array
- Reorder via drag → `PATCH columns/reorder`

### Custom fields builder

| Field type | UI control |
|------------|------------|
| `text` | Single line input |
| `number` | Number input |
| `date` | Date picker |
| `select` | Options list editor |
| `checkbox` | Boolean |

Saved via `POST/PATCH /projects/:id/fields`. Task forms read definitions and render dynamic fields.

### Workflow config

`PATCH /projects/:id` with `workflowConfig` JSON — visual editor for allowed transitions (admin only).

---

## 5. Components to share with task module

- `ProjectSelect` — from `GET /projects`
- `SprintSelect` — from `GET /projects/:id/sprints`
- `MemberAvatarGroup` — from members endpoint

---

## 6. Checklist

- [ ] Project list + create + templates
- [ ] Project overview dashboard
- [ ] Members management
- [ ] Board column editor
- [ ] Sprint UI (`pm.scrum` gate)
- [ ] Custom fields admin
- [ ] Automation rules list
- [ ] Archive/unarchive with confirmation

**Deep dive:** [api/03-projects.md](../../../api/03-projects.md) · [PERMISSION_MATRIX.md](../../../PERMISSION_MATRIX.md)

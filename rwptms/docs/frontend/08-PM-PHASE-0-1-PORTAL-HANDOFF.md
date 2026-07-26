# Project Management Phase 0–1 — Customer Portal Frontend Handoff

**Audience:** Frontend engineers building `portal/rwptms-portal` (customer workspace)  
**Backend status:** Phase 0 reliability + Phase 1 professional PM APIs are live on gateway  
**Product rules:** [TASKIO_PRODUCT_PRINCIPLES.md](../product/TASKIO_PRODUCT_PRINCIPLES.md)  
**Strategy:** [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](../product/TASKIO_GLOBAL_PRODUCT_STRATEGY.md)  
**Events:** [TASKIO_EVENT_CATALOG.md](../product/TASKIO_EVENT_CATALOG.md)

| | |
|--|--|
| **App** | Customer workspace SPA |
| **Typical URL** | `https://{slug}.taskio.digital` |
| **API plane** | Gateway `/v1/*` |
| **Envelope** | `{ success: true, data, meta?, request_id? }` — see [05-API-REQUEST-RESPONSE-GUIDE.md](./05-API-REQUEST-RESPONSE-GUIDE.md) |
| **Auth** | Workspace JWT (`Authorization: Bearer …`) |

**Goal of this doc:** Tell the portal team exactly what changed on the backend and what UI, API clients, types, and realtime hooks to ship so Phase 0–1 feel complete in the product—not a Jira clone, an **Accountable Work Platform**.

---

## 1. Scope summary

### Already partially in portal

- Create task modal: `issueType` + epic picker (started)
- Task detail: epic select in planning section (started)
- Kanban, sprints, comments, watchers add/remove (partial)

### Must finish in portal (this handoff)

| Priority | Area | Why |
|----------|------|-----|
| P0 | Realtime board status | Listen to fixed WS events so cards move without refresh |
| P0 | Notifications | Comment / overdue / mention / watcher types render correctly |
| P0 | Timers on checkout | UI clears when sessions close |
| P1 | Epic hub UX | Roll-up, children list, type badges |
| P1 | Blocked indicators | Board/backlog show `isBlocked` |
| P1 | Labels + custom fields + startDate | Settings + issue panel |
| P1 | Mentions + watchers list | Comment editor + watchers UI |
| P1 | Agile charts + sprint cancel/archive | Reports tab + sprint actions |
| P1 | Automations settings | List / toggle / create v1 |
| P1 | Template picker fidelity | Show what template applies |
| P1 | Saved views | Backlog/board filter presets |

**Out of scope here:** Phase 2+ (roadmap, Gantt, timesheets, AI).

---

## 2. Information architecture (routes to add or extend)

Suggested routes under existing project hub (`/admin/projects/:id` or `/projects/:id` — match current router):

| Route | Purpose | Entitlement / role |
|-------|---------|-------------------|
| `…/board` | Kanban + blocker badges + type chips | `core.pm` |
| `…/backlog` | Filters: type, epic, label + saved views | `core.pm` |
| `…/epics` | Epic list with roll-up bars | `pm.epics` |
| `…/epics/:epicId` | Epic detail: children, points, progress | `pm.epics` |
| `…/sprints` | Start / complete / **cancel** / **archive** | `pm.scrum` |
| `…/reports` | Burndown, velocity, CFD, workload charts | `pm.scrum` / `core.pm` |
| `…/settings/labels` | Label CRUD | project admin / manager |
| `…/settings/fields` | Custom field defs (API already existed) | manager+ |
| `…/settings/automations` | Rules list, toggle, create v1 | manager+ / proj admin |
| Task panel (drawer) | Epic, type, startDate, custom fields, watchers, mentions | member write |

Do **not** invent new micro-frontends. Extend existing admin/employee project pages.

---

## 3. TypeScript contracts (portal)

Update `src/types` and `src/api/tasks.ts` / `projects.ts` to match.

```typescript
type IssueType = 'epic' | 'story' | 'task' | 'bug' | 'subtask';

interface Task {
  id: string;
  projectId: string;
  title: string;
  issueType?: IssueType | string;
  epicId?: string | null;
  parentTaskId?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  storyPoints?: number | null;
  customFields?: Record<string, unknown>;
  isBlocked?: boolean;
  watchers?: Array<{ userId: string; issueId: string }>;
  links?: Array<{
    id: string;
    sourceId: string;
    targetId: string;
    linkType: string;
  }>;
  // …existing fields
}

interface ProjectEpic {
  id: string;
  projectId: string;
  title?: string;
  name?: string; // alias of title
  childCount?: number;
  childIssueCount?: number;
  doneCount?: number;
  openCount?: number;
  storyPointsSum?: number;
  childStoryPointsTotal?: number;
}

interface ProjectLabel {
  id: string;
  projectId: string;
  name: string;
  color: string | null;
  createdAt?: string;
}

interface SavedIssueView {
  id: string;
  name: string;
  entityType: 'issue';
  filterJson: Record<string, unknown> & { projectId: string };
  isShared: boolean;
}
```

**Display rule for epics:** `epic.title ?? epic.name ?? shortId`.

---

## 4. API reference (new / changed)

All paths are under `/v1`. Success: `data` (and `meta` when paginated).

### 4.1 Tasks

#### `GET /tasks`

| Query | Type | Notes |
|-------|------|--------|
| `projectId` | uuid | **required** |
| `issueType` | string | `epic\|story\|task\|bug\|subtask` |
| `epicId` | uuid | children of epic |
| `label` | string | label name in `labels[]` |
| `assigneeId`, `status`, `priority`, `sprintId`, `inBacklog`, `page`, `limit`, `archived` | existing | unchanged |

**Response `data[]`:** each task may include `isBlocked: boolean`.

#### `POST /tasks` / `PATCH /tasks/:id`

New/confirmed body fields:

```json
{
  "projectId": "…",
  "title": "…",
  "issueType": "story",
  "epicId": "…",
  "parentTaskId": "…",
  "startDate": "2026-08-01",
  "customFields": { "client": "Acme" },
  "storyPoints": 5
}
```

Rules (enforce in UI before submit):

- `issueType === 'epic'` → hide epic picker; do not send `epicId`
- `issueType === 'subtask'` → require `parentTaskId`
- Epic cannot be subtask parent (API rejects)

**Full portal UX for subtasks (create from parent only, board/Gantt rules):** [10-PM-SUBTASKS-PORTAL-HANDOFF.md](./10-PM-SUBTASKS-PORTAL-HANDOFF.md)

#### `GET /tasks/:id`

Now returns:

- `watchers[]`
- `links[]`
- `isBlocked`
- `epicId`, `issueType`, `startDate`, `customFields`

#### `GET /tasks/:id/watchers`

```json
{ "success": true, "data": [{ "userId": "…", "issueId": "…" }] }
```

#### `POST /tasks/:id/watchers` / `DELETE /tasks/:id/watchers/:watchUserId`

Existing — keep; refresh watchers list after mutate.

#### Mentions in comments

`POST /tasks/:id/comments` body unchanged: `{ "content": "…" }`.

Server parses:

- `@aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`
- `@[aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee]`

Portal: mention autocomplete should insert one of those forms (prefer `@[uuid]` for clarity).

---

### 4.2 Epics

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/projects/:id/epics` | List + roll-up fields |
| `GET` | `/projects/:id/epics/:epicId` | Single epic roll-up |
| `GET` | `/projects/:id/epics/:epicId/children?page&limit` | Paginated children |

**Entitlement:** `pm.epics` (same as existing epics list).

Epic roll-up fields to render:

| Field | UI |
|-------|-----|
| `childCount` / `childIssueCount` | Total children |
| `doneCount` / `openCount` | Progress fraction |
| `storyPointsSum` / `childStoryPointsTotal` | Points (non-subtask children) |

Progress bar: `doneCount / max(childCount, 1)`.

---

### 4.3 Labels

| Method | Path |
|--------|------|
| `GET` | `/projects/:id/labels` |
| `POST` | `/projects/:id/labels` `{ name, color? }` |
| `PATCH` | `/projects/:id/labels/:labelId` |
| `DELETE` | `/projects/:id/labels/:labelId` |

Issue tags still use string array `tags` / `labels` on the issue. Prefer selecting from project label catalog when tagging.

---

### 4.4 Custom fields + start date

Field definitions (existing):

- `GET|POST /projects/:id/fields` (canonical)
- `PATCH|DELETE /projects/:id/fields/:fieldId`
- **Alias also works:** `/projects/:id/field-definitions` (same handlers)

Prefer `/fields` in new portal code.

Issue values: `customFields` on create/update.  
Start date: `startDate` (`YYYY-MM-DD`) next to due date on create + detail.

---

### 4.5 Sprints

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/projects/sprints/:sprintId/cancel` | Not allowed if completed |
| `POST` | `/projects/sprints/:sprintId/archive` | Soft archive |

UI: confirm dialogs; disable cancel on `status === 'completed'`; show archived badge.

---

### 4.6 Project reports (charts)

| Method | Path | Query |
|--------|------|-------|
| `GET` | `/projects/:id/reports/burndown` | `sprintId` (required), `metric?` |
| `GET` | `/projects/:id/reports/velocity` | `lastN?` (default 5) |
| `GET` | `/projects/:id/reports/cfd` | `daysBack?` (default 30) |
| `GET` | `/projects/:id/reports/workload` | — |

**Critical:** charts come from `report-svc` via gateway. Do **not** aggregate burndown/velocity in the browser from raw task lists.

Empty states:

- No active/completed sprint → empty burndown with CTA “Select a sprint”
- No history → empty velocity

---

### 4.7 Automations

| Method | Path | Body |
|--------|------|------|
| `GET` | `/projects/:id/automations` | — |
| `POST` | `/projects/:id/automations` | see below |
| `PATCH` | `/projects/:id/automations/:ruleId` | `{ isActive: boolean }` |
| `DELETE` | `/projects/:id/automations/:ruleId` | — |

Create body (v1):

```json
{
  "name": "Notify assignee on overdue",
  "triggerType": "issue_overdue",
  "conditionType": "always",
  "conditionConfig": {},
  "actionType": "notify",
  "actionConfig": { "audience": "assignees", "title": "Issue overdue" },
  "isActive": true
}
```

**Allowed `triggerType`:**  
`issue_created` · `issue_updated` · `status_changed` · `issue_status_changed` · `assignee_changed` · `issue_overdue` · `sprint_started` · `sprint_completed`

**Allowed `actionType`:**  
`notify` · `notify_sprint_assignees` · `assign_project_lead` · `change_status` · `close_child_issues`

**Allowed `conditionType`:**  
`always` · `issue_type` · `priority_in` · `status_is`

`change_status` requires `actionConfig.status`.

UI: rule builder with dropdowns only—no free-form action JSON for v1 users.

---

### 4.8 Templates

| Method | Path |
|--------|------|
| `GET` | `/projects/templates` |
| `POST` | `/projects/from-template` `{ templateSlug, name, key? }` |

Response now includes applied metadata, e.g. `template.appliedColumns`.  
Create-project UX: show template description + “Applies N board columns” when selecting a template.

---

### 4.9 Saved views

| Method | Path |
|--------|------|
| `GET` | `/projects/:id/views` |
| `POST` | `/projects/:id/views` `{ name, filterJson?, isShared? }` |
| `PATCH` | `/projects/:id/views/:viewId` |
| `DELETE` | `/projects/:id/views/:viewId` |

`filterJson` is merged with `projectId` on the server. Store current backlog filters (status, assignee, issueType, epicId, label, sprintId, inBacklog).

Also available globally: `GET|POST /v1/views` — prefer **project-scoped** routes for PM UX.

---

### 4.10 Members (permission change)

`POST /projects/:id/members` and `DELETE /projects/:id/members/:memberUserId` no longer require org `manager`/`org_admin` only.

**Now:** project capability `members:manage` (project **admin** / **manager**) or org admin.

UI: show “Add member” for project admins even when JWT role is `employee`.

---

## 5. Realtime (WebSocket)

Join project room as today (`project:{projectId}`).

| Socket event | Action in UI |
|--------------|--------------|
| `task:status_changed` | Move/update card on board (canonical FE event) |
| `issue:status_changed` | Same as above (optional dual listen) |
| `task:comment_added` / `issue:comment_added` | Refresh comments if panel open |
| `issue:updated` | Patch task in cache |
| `issue:watcher_added` | Refresh watchers if listening (if emitted to WS later; for now invalidate on REST) |

**Do not** poll the board when WS is connected. On reconnect, invalidate React Query keys for board + tasks.

Payload tips:

- Prefer `taskId` or `issueId` (both may be present after dual-emit)
- Always scope by `projectId`

---

## 6. Notifications UI

Ensure notification center maps types:

| `type` | Title / copy | Deep link |
|--------|--------------|-----------|
| `task_comment` | New comment / mention / watched | `/…/tasks/:id` or open panel |
| `task_overdue` | Task overdue | same |
| `automation` | Automation rule fired | task or project |

Mentions and watcher alerts reuse `task_comment` with different titles from the API—render `title` + `body` as returned.

---

## 7. Screen specifications

### 7.1 Board (Kanban)

**User goal:** Flow work with clear type and blockers.

| Element | Spec |
|---------|------|
| Card badge | Issue type chip (`story`, `bug`, …) |
| Blocked | Icon/tooltip when `isBlocked === true` |
| DnD | Existing reorder; WS updates other clients |
| Empty column | Existing empty state |
| Loading | Skeleton columns |
| Error | Toast + retry invalidate |

### 7.2 Backlog

**User goal:** Plan and filter the work graph.

| Filter | Query param |
|--------|-------------|
| Type | `issueType` |
| Epic | `epicId` |
| Label | `label` |
| Sprint / backlog | existing |

Saved views dropdown: apply → set filters; Save → `POST …/views`.

### 7.3 Epic list + epic detail

**List:** name, open/done counts, points, progress bar.  
**Detail:**

1. Header: title, key, progress  
2. Children table (from `/children`)  
3. CTA: “Create story in this epic” → create modal with `epicId` + `issueType: 'story'`

Empty: “No epics yet” + create epic (`issueType: 'epic'`).

### 7.4 Task detail panel

| Section | Behavior |
|---------|----------|
| Type | Select (disabled if rules break hierarchy) |
| Epic | Select from `listProjectEpics` (hidden for epics) |
| Dates | `startDate` + `dueDate` |
| Custom fields | Render defs; PATCH `customFields` |
| Watchers | List + add self / remove |
| Comments | Mention autocomplete |
| Links | Show `links` + blocker state |

### 7.5 Sprint list

Actions menu: Start · Complete · **Cancel** · **Archive** with confirm copy:

- Cancel: “Cancel this sprint? Issues stay on the board; sprint status becomes cancelled.”
- Archive: “Hide this sprint from active lists.”

### 7.6 Reports

Four cards/tabs: Burndown · Velocity · CFD · Workload.  
Use a chart library already in the portal; map `data` from report endpoints 1:1.  
Loading / empty / error required on each chart.

### 7.7 Automations settings

Table: name, trigger, action, active toggle, delete.  
Create drawer: constrained dropdowns per §4.7.  
Empty: “No rules yet — automate status changes and notifications.”

### 7.8 Labels settings

Simple CRUD table (name + color picker).  
Used by backlog filter and tag picker.

### 7.9 Create project from template

Template cards show name, description, and applied structure hint after selection.  
On success, navigate to new project board.

---

## 8. Permissions matrix (UI gates)

| UI action | Allow when |
|-----------|------------|
| View board/backlog/epics | Project member |
| Create/edit issue | Write capability (not viewer) |
| Epic screens | Entitlement `pm.epics` |
| Sprints + burndown/velocity | Entitlement `pm.scrum` |
| Cancel/archive sprint | `sprint:manage` (proj manager/admin) or org elevated |
| Labels / fields / automations | Project admin/manager (or org admin) |
| Add/remove members | `members:manage` (proj admin/manager) **or** org admin — **not** org-role-only |

Hide controls; still handle `403` with toast.

---

## 9. React Query keys (recommended)

```ts
projectKeys.epics(projectId)
projectKeys.epic(projectId, epicId)
projectKeys.epicChildren(projectId, epicId)
projectKeys.labels(projectId)
projectKeys.views(projectId)
projectKeys.automations(projectId)
projectKeys.reportBurndown(projectId, sprintId)
projectKeys.reportVelocity(projectId)
projectKeys.reportCfd(projectId)
projectKeys.reportWorkload(projectId)
projectKeys.taskWatchers(taskId)
```

Invalidate on WS `task:status_changed` / `issue:updated` for board keys.

---

## 10. API client checklist (`src/api`)

| Function | Status |
|----------|--------|
| `listProjectEpics` | Exists — map `title`/`name` + roll-up fields |
| `getProjectEpic` | **Add** |
| `listEpicChildren` | **Add** |
| `listProjectLabels` / create / update / delete | **Add** |
| `cancelSprint` / `archiveSprint` | **Add** |
| `getProjectBurndown` / `Velocity` / `Cfd` / `Workload` | **Add** |
| `listProjectAutomations` / create / patch / delete | **Add** (create may exist) |
| `listProjectViews` / create / update / delete | **Add** |
| `listTaskWatchers` | **Add** |
| `createTask` / `updateTask` | Extend `issueType`, `epicId`, `startDate`, `customFields` |
| `listProjectTasks` | Pass `issueType`, `epicId` |

---

## 11. Acceptance criteria (portal QA)

### Phase 0 polish

- [ ] Two browsers on same board: status drag updates the other without refresh  
- [ ] Comment on assigned task → assignee notification appears  
- [ ] Checkout with running timer → timer UI clears  
- [ ] Project admin (non–org-admin) can add/remove members  

### Phase 1

- [ ] Create story under epic; epic detail shows child + points roll-up  
- [ ] Board shows type badge + blocked icon when `isBlocked`  
- [ ] Labels CRUD; filter backlog by label  
- [ ] Custom fields + start date save and reload on task panel  
- [ ] `@mention` notifies mentioned user  
- [ ] Watchers list + watch button works  
- [ ] Burndown/velocity/CFD/workload render from gateway (no client-side fake math)  
- [ ] Sprint cancel + archive work with confirms  
- [ ] Automations: create notify rule, toggle off, list updates  
- [ ] Template create applies visible columns on new board  
- [ ] Saved view restore filters on backlog  

### Definition of Done (per screen)

Backend already ships APIs. Frontend DoD still requires:

1. UI wired to live APIs  
2. Permissions gated  
3. Loading / empty / error states  
4. Realtime or query invalidation  
5. Basic tests or Storybook where the team usually covers UI  

---

## 12. Implementation order (frontend)

1. Types + API clients  
2. WS status listener fix + notification mapping  
3. Task panel: type, epic, startDate, custom fields, watchers, mentions  
4. Board badges + `isBlocked`  
5. Epic list/detail pages  
6. Sprint cancel/archive  
7. Reports charts page  
8. Labels settings  
9. Automations settings  
10. Saved views on backlog  
11. Template picker copy  

Estimated sequencing keeps users unblocked early (board + panel) before charts/settings.

---

## 13. Related docs

| Doc | Use |
|-----|-----|
| [apps/project-svc/customer-portal.md](./apps/project-svc/customer-portal.md) | Base project routes |
| [apps/task-svc/customer-portal.md](./apps/task-svc/customer-portal.md) | Task surfaces |
| [apps/ws-gateway/customer-portal.md](./apps/ws-gateway/customer-portal.md) | Realtime join patterns |
| [api-reference/project-svc.md](./api-reference/project-svc.md) | Older contract — prefer this handoff for Phase 0–1 deltas |
| [api-reference/task-svc.md](./api-reference/task-svc.md) | Older contract — prefer this handoff for deltas |
| [../product/PHASE_0_IMPLEMENTATION_CHECKLIST.md](../product/PHASE_0_IMPLEMENTATION_CHECKLIST.md) | Backend Phase 0 |
| [../product/PHASE_1_IMPLEMENTATION_BACKLOG.md](../product/PHASE_1_IMPLEMENTATION_BACKLOG.md) | Backend Phase 1 backlog |

---

## 14. Non-goals / anti-patterns

- Do not clone Jira’s IA; keep Taskio’s project hub + accountable loop (plan → person → time → progress).  
- Do not compute agile charts in the SPA from task dumps.  
- Do not call microservice NATS subjects from the browser.  
- Do not skip tenant-scoped errors—treat `404` as not found (may be cross-tenant).  
- Do not ship automation UI that posts arbitrary unvalidated `actionType` strings outside the allow-list.

---

**Document owner:** Backend / PM handoff for portal  
**Last updated:** 2026-07-26  
**Backend prerequisite:** Restart gateway + services after Phase 0–1 deploy so new routes and NATS patterns are loaded.

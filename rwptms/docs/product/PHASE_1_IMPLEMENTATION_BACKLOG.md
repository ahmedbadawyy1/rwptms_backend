# Phase 1 — Professional Project Management Backlog

**Depends on:** Phase 0 exit criteria green — [PHASE_0_IMPLEMENTATION_CHECKLIST.md](./PHASE_0_IMPLEMENTATION_CHECKLIST.md)  
**Strategy:** [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](./TASKIO_GLOBAL_PRODUCT_STRATEGY.md)  
**Principles:** [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md)  
**Portal FE handoff:** [../frontend/08-PM-PHASE-0-1-PORTAL-HANDOFF.md](../frontend/08-PM-PHASE-0-1-PORTAL-HANDOFF.md)

**Rule:** Do not implement Phase 1 until Phase 0 is complete. Each feature must ship backend + API + frontend + permissions + events + tests.

---

## Tracking

| Epic | Title | Owner services | Status |
|------|-------|----------------|--------|
| P1-E1 | Complete Hierarchy UX | `task-svc`, `gateway`, portal | Backend done |
| P1-E2 | Dependencies Completeness | `task-svc`, `gateway`, portal | Backend done |
| P1-E3 | Custom Fields + Labels | `project-svc`, `task-svc`, `gateway`, portal | Backend done |
| P1-E4 | Watchers + @Mentions | `task-svc`, `notif-svc`, `gateway`, portal | Backend done |
| P1-E5 | Scrum Professional | `project-svc`, `report-svc`, `gateway`, portal | Backend done |
| P1-E6 | Automation UX | `project-svc`, `gateway`, portal | Backend done (API; UI later) |
| P1-E7 | Templates Fidelity | `project-svc`, `gateway`, portal | Backend done |
| P1-E8 | Saved Views | `report-svc`, `gateway`, portal | Backend done |

---

## P1-E1 — Complete Hierarchy UX

### Feature: Epic / story / task / bug / subtask hierarchy in product UX

### User stories

1. As a PM, I want epic roll-up of child counts and story points so I can see feature progress.
2. As a contributor, I want to create stories/tasks/bugs under an epic and subtasks under a parent.
3. As a viewer, I want clear type badges and hierarchy breadcrumbs on the issue panel.

### Acceptance criteria

- [ ] Epic detail shows child issues list + open/done counts
- [ ] Story points roll up from children (document rule: sum of non-subtask children or configured rule)
- [ ] Subtask cannot be an epic; epic cannot be parent of epic (existing rules enforced in UI)
- [ ] Bug / story / task types selectable and filterable
- [ ] Activity recorded on hierarchy changes
- [ ] Events published on hierarchy field changes
- [ ] Permissions: project read for view; write for mutate
- [ ] Tests for roll-up and validation

### Backend tasks

- [ ] Epic children list query (by `epicId`) with pagination
- [ ] Roll-up endpoint or fields on epic get (`childCount`, `doneCount`, `storyPointsSum`)
- [ ] Enforce hierarchy rules in create/update (complete coverage)

### Database tasks

- [ ] Verify indexes: `(project_id, epic_id)`, `(project_id, parent_id)`, `(project_id, issue_type)`

### API tasks

- [ ] `GET /v1/tasks/:epicId/children` or `GET /v1/projects/:id/epics/:epicId`
- [ ] Include roll-up fields on epic `GET`
- [ ] Filter `issueType` on list endpoints documented

### Frontend tasks

- [ ] Epic panel: children table, progress bar, points
- [ ] Create flow: type + epic + parent selectors
- [ ] Board/backlog badges for type
- [ ] Empty / loading / error states

### Event tasks

- [ ] `issue.updated` includes `epicId` / `parentId` deltas (canonical catalog)

### Test tasks

- [ ] Unit: hierarchy validation + roll-up math
- [ ] API: children list isolation by org/project
- [ ] FE: create under epic and see roll-up refresh

---

## P1-E2 — Dependencies Completeness

### Feature: Issue links / blockers with full API↔UI parity

### User stories

1. As a contributor, I want to link issues (blocks / is blocked by / relates) so sequencing is visible.
2. As a board user, I want blocker indicators so I do not pull blocked work.

### Acceptance criteria

- [ ] Gateway DTOs match task-svc link types and fields
- [ ] Create / list / delete links via API
- [ ] Board shows blocked badge when open blocker exists
- [ ] Cannot complete (or warn per product rule) when blocked — document chosen rule
- [ ] Events on link create/delete
- [ ] Permissions + tests

### Backend tasks

- [ ] Align link service validation (same project, no cycles for blocks if required)
- [ ] Query helper: `isBlocked` for issue ids (batch for board)

### Database tasks

- [ ] Confirm link table indexes on `from_issue_id`, `to_issue_id`, type

### API tasks

- [ ] Parity review of link DTOs vs entity
- [ ] Document link types in OpenAPI

### Frontend tasks

- [ ] Links section on issue panel
- [ ] Board card blocker indicator
- [ ] Empty state when no links

### Event tasks

- [ ] `issue.link_added` / `issue.link_removed` (canonical names)

### Test tasks

- [ ] API CRUD + cross-project reject
- [ ] Board batch blocked flags

---

## P1-E3 — Custom Fields + Labels

### Feature: Project labels and custom fields end-to-end

### User stories

1. As a PM, I want project labels so we can tag work consistently.
2. As a PM, I want custom fields on issues so we capture industry-specific data.
3. As a contributor, I want `startDate` exposed in API/UI alongside due date.

### Acceptance criteria

- [ ] ProjectLabel CRUD (create/list/update/delete) with org/project isolation
- [ ] Issues can set labels; list/filter by label
- [ ] Custom field definitions per project; values on issues
- [ ] `startDate` on gateway create/update DTOs and portal
- [ ] Permissions: configure fields = project admin capability; set values = write
- [ ] Events on label/field definition changes where needed
- [ ] Tests full stack

### Backend tasks

- [ ] Complete ProjectLabel service if stubby
- [ ] Custom field definition + value storage (or finish partial schema)
- [ ] Wire `startDate` through service if gateway-gapped

### Database tasks

- [ ] Tables/columns for labels, custom field defs/values as needed
- [ ] Migrations additive; tenant columns required

### API tasks

- [ ] `/v1/projects/:id/labels` CRUD
- [ ] `/v1/projects/:id/custom-fields` CRUD
- [ ] Issue payload: `labelIds`, `customFields`, `startDate`

### Frontend tasks

- [ ] Project settings: labels + custom field builder (MVP types: text, number, select, date)
- [ ] Issue panel fields
- [ ] Filter by label on backlog

### Event tasks

- [ ] Document any `project.label.*` / `issue.updated` field changes

### Test tasks

- [ ] CRUD isolation tests
- [ ] Issue update with labels/custom fields

---

## P1-E4 — Watchers + @Mentions

### Feature: Watchers notify + comment mentions

### User stories

1. As a stakeholder, I want to watch an issue and get notified on key changes.
2. As a commenter, I want to @mention a teammate so they are notified.

### Acceptance criteria

- [ ] Add/remove watcher; list watchers on issue get
- [ ] Watchers notified on comment / status / assignee (per prefs)
- [ ] `@Name` or `@userId` in comments parsed → mention notification
- [ ] Mentions only within same org/project membership
- [ ] Permissions + tests
- [ ] No duplicate spam (watcher + mention de-dupe rule documented)

### Backend tasks

- [ ] Watcher service complete if partial
- [ ] Mention parser in comment create
- [ ] Emit mention + watcher notification events

### Database tasks

- [ ] Watchers table indexes; optional mentions table or embed in activity

### API tasks

- [ ] `POST/DELETE /v1/tasks/:id/watchers`
- [ ] Issue get includes `watchers[]`
- [ ] Comment create accepts body with mentions (server-parsed)

### Frontend tasks

- [ ] Watch button on issue panel
- [ ] Mention autocomplete in comment editor
- [ ] Notification deep link to issue

### Event tasks

- [ ] `issue.watcher_added`, `task.mentioned`, reuse comment/status events for watchers

### Test tasks

- [ ] Watcher notify path
- [ ] Mention only notifies intended user
- [ ] Isolation: cannot mention out-of-org user productively

---

## P1-E5 — Scrum Professional

### Feature: Full sprint lifecycle + agile charts in portal

### User stories

1. As a Scrum lead, I want to cancel/archive sprints via API and UI.
2. As a team, I want burndown, velocity, and CFD charts in the project reports area.

### Acceptance criteria

- [ ] Sprint cancel + archive HTTP endpoints + UI actions
- [ ] Gateway proxies `report.project.*` charts (burndown, velocity, CFD at minimum)
- [ ] Portal charts render with loading/empty/error
- [ ] Cache headers or report-svc cache used; portal does not run raw SQL
- [ ] Permissions: view reports = project read; mutate sprint = manage
- [ ] Tests for cancel semantics + report gateway authz

### Backend tasks

- [ ] Sprint cancel/archive in `project-svc` if missing HTTP/NATS
- [ ] Ensure report-svc chart handlers stable

### API tasks

- [ ] `POST /v1/projects/:id/sprints/:sprintId/cancel`
- [ ] `POST /v1/projects/:id/sprints/:sprintId/archive`
- [ ] `GET /v1/projects/:id/reports/burndown|velocity|cfd`

### Frontend tasks

- [ ] Sprint menu: cancel/archive with confirm
- [ ] Reports tab charts
- [ ] Empty state when no sprint data

### Event tasks

- [ ] `sprint.cancelled`, `sprint.archived` canonical

### Test tasks

- [ ] Sprint state transitions
- [ ] Gateway report proxy returns data for member; 403 for outsider

---

## P1-E6 — Automation UX

### Feature: Rule builder v1 (status / assign / notify)

### User stories

1. As a project admin, I want to create simple automation rules without API calls.
2. As a project admin, I want to enable/disable rules from settings.

### Acceptance criteria

- [ ] UI to create rule: trigger (status changed, issue created) + action (set status, assign, notify)
- [ ] List / toggle / delete in project settings
- [ ] Uses P0-E6 HTTP APIs
- [ ] Invalid rules rejected with clear errors
- [ ] Permissions: project admin / capability
- [ ] Tests: create rule → trigger → action

### Backend tasks

- [ ] Ensure create-rule API complete for v1 action set
- [ ] Validate action payloads

### API tasks

- [ ] `POST /v1/projects/:id/automations`
- [ ] `GET` / `PATCH` / `DELETE` as needed

### Frontend tasks

- [ ] Automations settings page
- [ ] Rule form + list
- [ ] Empty state CTA

### Event tasks

- [ ] Reuse automation engine events; no new microservice

### Test tasks

- [ ] E2E: status change → notify action
- [ ] Permission denied for employee without capability

---

## P1-E7 — Templates Fidelity

### Feature: Create project from template applies real structure

### User stories

1. As an org admin, I want creating from a template to apply columns, issue types, and workflow—not an empty shell.

### Acceptance criteria

- [ ] `createFromTemplate` applies board columns, WIP defaults, workflow edges, default issue types/labels as defined by template
- [ ] Template catalog lists available templates
- [ ] Failure is transactional (no half-applied project) or documented compensating cleanup
- [ ] Permissions: project create
- [ ] Tests for each shipped template

### Backend tasks

- [ ] Finish apply path in `project-svc` template service
- [ ] Seed/repair built-in templates

### Database tasks

- [ ] Template definition storage complete; migrations if needed

### API tasks

- [ ] `POST /v1/projects/from-template`
- [ ] `GET /v1/project-templates`

### Frontend tasks

- [ ] Template picker on create project
- [ ] Preview of what template includes

### Event tasks

- [ ] `project.created` includes `templateId` if any

### Test tasks

- [ ] Snapshot: project after template has expected columns/workflow

---

## P1-E8 — Saved Views

### Feature: Saved issue views in PM UX

### User stories

1. As a user, I want to save backlog/board filters as named views and reopen them later.

### Acceptance criteria

- [ ] CRUD saved views via gateway (backed by `report-svc` `saved_views` or owning store)
- [ ] Views scoped to user + project (and org)
- [ ] Portal backlog/board can apply a saved view
- [ ] Permissions: owner can mutate; project members can use shared views if supported (document MVP: private only OK)
- [ ] Tests isolation

### Backend tasks

- [ ] Wire existing saved_views to NATS/HTTP if missing pieces

### API tasks

- [ ] `GET/POST/PATCH/DELETE /v1/projects/:id/views`

### Frontend tasks

- [ ] Views dropdown on backlog
- [ ] Save current filters dialog
- [ ] Empty / loading / error

### Event tasks

- [ ] Optional; document if none

### Test tasks

- [ ] CRUD + tenant isolation
- [ ] FE apply view restores filters

---

## Phase 1 exit criteria

- [ ] All P1-E1…E8 acceptance criteria checked
- [ ] Agile charts usable in portal without direct DB access from FE
- [ ] Hierarchy, labels/custom fields, watchers/mentions usable end-to-end
- [ ] Automations creatable from UI
- [ ] Templates produce real project structure
- [ ] Principles DoD satisfied per epic
- [ ] No Phase 2 scope mixed in unless separately approved

**When green:** start Phase 2 planning/resources from the global strategy.

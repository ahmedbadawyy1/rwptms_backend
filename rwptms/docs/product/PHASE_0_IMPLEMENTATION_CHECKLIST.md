# Phase 0 — Implementation Checklist

**Goal:** Make sold PM capabilities reliable before any Phase 1+ feature work.  
**Principles:** [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md)  
**Strategy:** [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](./TASKIO_GLOBAL_PRODUCT_STRATEGY.md)  
**Baseline bugs:** PM system analysis (notification payloads, WS naming, timer orphans, epic linking, bulk SM bypass, automation notify, permission/tenant gaps)

**Rule:** Do not start Phase 1 until **Exit criteria** at the bottom are green.

**Definition of Done (every epic):** backend + API (if user-facing) + frontend (if user-facing) + permissions + events + tests — per Product Principle #4.

---

## Tracking

| Epic | Title | Owner services | Status |
|------|-------|----------------|--------|
| P0-E1 | Notification Contract Repair | `task-svc`, `report-svc`, `notif-svc` | Done |
| P0-E2 | Realtime Status Events | `task-svc`, `ws-gateway` | Done |
| P0-E3 | Timer Lifecycle Integrity | `time-svc` (+ emitters in task/project) | Done |
| P0-E4 | Epic Linking API | `task-svc`, `gateway`, portal | Done |
| P0-E5 | State Machine on Bulk | `task-svc` | Done |
| P0-E6 | Automation Notify | `project-svc`, `notif-svc`, `gateway` | Done |
| P0-E7 | Permission and Tenant Hardening | `gateway`, `project-svc`, `task-svc`, `report-svc` | Done |
| P0-E8 | Event Catalog and Tests | shared docs + all PM services | Done |

---

## P0-E1 — Notification Contract Repair

### User story

As an assignee (or manager), I receive correct in-app notifications when someone comments on my task or when my task is overdue.

### Acceptance criteria

- [ ] Comment notification payload fields match what `notif-svc` expects
- [ ] Overdue cron payload fields match what `notif-svc` expects
- [ ] User notification preferences are respected
- [ ] No cross-tenant delivery (`organizationId` enforced)
- [ ] Contract + integration tests cover emit → consume for both paths

### Backend tasks

- [ ] Audit emit sites in `task-svc` for comment-added events
- [ ] Audit overdue job in `report-svc` (or owning cron) for field names
- [ ] Align `notif-svc` handlers / DTOs to one canonical schema
- [ ] Fix mismatches (rename fields or adapt consumer — prefer one canonical contract)

### API tasks

- [ ] No new public API required unless prefs endpoints need docs update
- [ ] Document notification types in event catalog (P0-E8)

### Event tasks

- [ ] Canonical: `task.comment_added` (or documented `issue.*` alias with single mapping)
- [ ] Canonical: `task.overdue`
- [ ] Payload includes: `organizationId`, `projectId`, `taskId`/`issueId`, `actorUserId` (if any), `assigneeUserId`, required display fields

### Frontend tasks

- [ ] Verify notification center renders repaired payloads (no FE feature work)
- [ ] Fix FE mapping only if field names changed and UI breaks

### Test tasks

- [ ] Unit: payload builders
- [ ] Integration: publish → notif row created for correct user/org
- [ ] Isolation: org A event never notifies org B

### Suggested files

- `apps/task-svc` (comment emit)
- `apps/report-svc` (overdue cron)
- `apps/notif-svc` (handlers)

---

## P0-E2 — Realtime Status Events

### User story

As a board user, when a task status changes (including by another user), my Kanban board updates without a full page refresh.

### Acceptance criteria

- [ ] One canonical status-changed event name in the catalog
- [ ] Emitters and `ws-gateway` agree (alias map allowed only in one place)
- [ ] Project room clients receive status updates
- [ ] WS integration test passes

### Backend tasks

- [ ] Inventory emits: `issue.status_changed` vs `task.status_changed`
- [ ] Choose canonical name; update emitters OR add explicit alias in `ws-gateway`
- [ ] Ensure payload includes ids needed by portal board

### Event tasks

- [ ] Document canonical event + optional deprecated alias + removal date

### Frontend tasks

- [ ] Confirm portal listens to the canonical (or aliased) event
- [ ] Minimal listener fix only — no board redesign

### Test tasks

- [ ] WS integration: status change → socket event in project room
- [ ] Contract test for event name/payload

### Suggested files

- `apps/task-svc` (emitters)
- `apps/ws-gateway` (events controller / mappers)
- Portal board WS hooks

---

## P0-E3 — Timer Lifecycle Integrity

### User story

As a worker, when I check out or a task/project is archived, my open timers stop and worklogs stay consistent — no orphan sessions.

### Acceptance criteria

- [ ] `time.close_open_sessions` (or canonical equivalent) is consumed by `time-svc`
- [ ] Checkout closes open task timers / sessions per product rules
- [ ] Archive paths emit close events and timers stop
- [ ] Worklogs reconciled (no double-count / no silent drop without log)
- [ ] E2E or integration coverage for checkout + archive

### Backend tasks

- [ ] Implement / fix `time-svc` NATS listener for close-open-sessions
- [ ] Verify emitters on checkout and archive
- [ ] Sync worklog write path with timer stop

### Event tasks

- [ ] Document producer(s), payload (`organizationId`, `userId`, `taskId` optional, reason), consumer

### Frontend tasks

- [ ] Verify timer UI clears on checkout (fix only if broken)

### Test tasks

- [ ] Integration: start timer → checkout → no open timer
- [ ] Integration: start timer → archive task/project → no open timer

### Suggested files

- `apps/time-svc`
- Emit sites in `task-svc` / `project-svc` / time checkout flow

---

## P0-E4 — Epic Linking API

### User story

As a project manager, I want to assign a story (or task/bug) to an epic so I can track feature progress.

### Acceptance criteria

- [ ] User can set / clear `epicId` on create and update via API
- [ ] Gateway DTO accepts `epicId` and `issueType`
- [ ] Epic must exist, type = epic, same `projectId` / org
- [ ] Epic cannot be an invalid parent per existing hierarchy rules
- [ ] Activity / history recorded on change
- [ ] `issue.updated` (canonical) published with epic fields
- [ ] Permission: project member with write capability
- [ ] Portal: epic picker / field on task panel (minimum viable)
- [ ] Tests for validation + happy path + cross-project rejection

### Backend / DB tasks

- [ ] Wire `epicId` in `IssueService` create/update (field exists but was never set)
- [ ] Validate epic type and same project
- [ ] Confirm DB column / index on `epic_id` (add index if missing)

### API tasks

- [ ] Update gateway create/update task DTOs
- [ ] OpenAPI / docs note for `epicId`, `issueType`
- [ ] `GET` list epics already exists — verify gateway exposure

### Event tasks

- [ ] Emit update event including `epicId` before/after if useful for consumers

### Frontend tasks

- [ ] Epic select on create/edit task panel
- [ ] Show epic on issue detail
- [ ] Empty state when project has no epics

### Test tasks

- [ ] Unit: validation rules
- [ ] API: assign, clear, reject cross-project
- [ ] FE smoke: assign epic and reload

### Suggested files

- `apps/task-svc/src/services/issue.service.ts`
- `apps/gateway/src/controllers/task/dto/*`
- Portal task panel / API client

---

## P0-E5 — State Machine on Bulk

### User story

As a project admin, when I bulk-change status, invalid transitions are rejected the same way as single updates, and history/automation still see the changes.

### Acceptance criteria

- [ ] Bulk status updates call the same state machine as single updates
- [ ] Invalid transitions fail per item (or whole batch — document chosen semantics)
- [ ] Status history / activity written
- [ ] Downstream events emitted so automation can react
- [ ] Tests cover valid + invalid bulk transition

### Backend tasks

- [ ] Locate bulk update path in `task-svc`
- [ ] Route status changes through `task-state-machine` (or equivalent)
- [ ] Preserve permissions checks

### Event tasks

- [ ] Ensure bulk emits same canonical status events as single path

### Frontend tasks

- [ ] Surface per-item errors if API returns partial failures (minimal)

### Test tasks

- [ ] Unit/integration: bulk valid transition
- [ ] Unit/integration: bulk invalid transition rejected
- [ ] Assert history rows created

### Suggested files

- `apps/task-svc` bulk update + `task-state-machine.service.ts`

---

## P0-E6 — Automation Notify

### User story

As a project admin, I can list and toggle automation rules over HTTP, and when a rule’s notify action fires, the target user actually receives a notification.

### Acceptance criteria

- [ ] `automation.notify` (or canonical action event) is consumed by `notif-svc`
- [ ] Notification delivered with correct org/user/task context
- [ ] Gateway exposes list + toggle (or enable/disable) for project automations
- [ ] Permissions: org_admin and/or project admin capability — document and enforce
- [ ] Tests for consumer + gateway authz

### Backend tasks

- [ ] Implement notif consumer for automation notify
- [ ] Confirm project-svc enqueue / emit path
- [ ] Gateway controllers for list/toggle wired to project-svc NATS patterns

### API tasks

- [ ] `GET /v1/projects/:id/automations`
- [ ] `PATCH /v1/projects/:id/automations/:ruleId` (or toggle endpoint)
- [ ] Document request/response envelopes

### Event tasks

- [ ] Catalog automation action events and notify payload

### Frontend tasks

- [ ] Minimal list + toggle UI in project settings (or document as API-only if FE deferred — prefer minimal UI to satisfy DoD Principle #4 for user-facing admin)

### Test tasks

- [ ] Integration: rule fires → notify consumer → notification row
- [ ] Gateway permission tests

### Suggested files

- `apps/project-svc` automation
- `apps/notif-svc`
- `apps/gateway` project controllers
- Portal project settings

---

## P0-E7 — Permission and Tenant Hardening

### User story

As a project admin with the right project capability, I can manage members without being blocked by overly strict gateway `@Roles` that ignore project capabilities — and no list API leaks other tenants’ data.

### Acceptance criteria

- [ ] Gateway member-management routes respect project `members:manage` (or equivalent) capability, not only org role
- [ ] Document final policy matrix for org role vs project capability
- [ ] All reviewed list/search paths filter by `organizationId`
- [ ] Two-org isolation tests pass for projects, tasks, and key reports
- [ ] Cross-tenant access returns platform-standard error (`404` preferred)

### Backend / gateway tasks

- [ ] Inventory gateway `@Roles` on project member APIs vs `project-permission.service` capabilities
- [ ] Reconcile policy (capability-aware guards)
- [ ] Review `listProjects` / employee list comments and task list filters
- [ ] Review report list paths for org filter

### API tasks

- [ ] Update permission docs / `PERMISSION_MATRIX.md` if behavior changes

### Test tasks

- [ ] Gateway tests: project admin allowed; outsider denied
- [ ] Isolation fixtures: org A cannot read org B lists

### Suggested files

- `apps/gateway` project controllers / guards
- `apps/project-svc/src/services/project-permission.service.ts`
- `apps/task-svc` list methods
- `docs/PERMISSION_MATRIX.md`

---

## P0-E8 — Event Catalog and Tests

### Deliverable

A versioned NATS / domain event catalog plus automated contract tests so Phase 1+ cannot reintroduce silent payload/name drift.

### Acceptance criteria

- [ ] Catalog document lists canonical events for task/issue, time, automation, project lifecycle used by PM
- [ ] Each entry: name, version, payload fields, producers, consumers, notes
- [ ] Contract tests fail CI if producer payload diverges (at least for P0 events)
- [ ] Meaningful tests replace Hello World e2e stubs for: state machine, sprint basic flow, WIP violation or enforcement hook, automation notify path
- [ ] Catalog linked from this checklist and strategy doc

### Backend / docs tasks

- [ ] Create `docs/product/TASKIO_EVENT_CATALOG.md` (or `docs/events/…`) with P0 events first
- [ ] Add contract test harness pattern (shared lib or per-service)
- [ ] Replace stub e2e with real NATS/service tests for SM, sprint, WIP, automation

### Test tasks

- [ ] Contract suite green in CI for P0 event set
- [ ] SM / sprint / WIP / automation tests green

### Suggested outputs

- `docs/product/TASKIO_EVENT_CATALOG.md`
- Contract tests under relevant apps or `libs/shared`

---

## Implementation order (recommended)

1. **P0-E8** skeleton (catalog stub) in parallel with fixes — fill as each epic lands  
2. **P0-E1** Notifications  
3. **P0-E2** Realtime  
4. **P0-E3** Timers  
5. **P0-E5** Bulk SM (unblocks trustworthy automation)  
6. **P0-E6** Automation notify + HTTP  
7. **P0-E4** Epic linking (API + minimal FE)  
8. **P0-E7** Permissions + tenant isolation  
9. **P0-E8** Finalize catalog + broaden tests  

Adjust only if a dependency blocks (e.g. need catalog names before renaming WS events).

---

## Phase 0 exit criteria

All must be true:

- [ ] Comment and overdue notifications deliver with correct payloads
- [ ] Kanban/board receives status changes over WS without refresh
- [ ] Checkout and archive leave no orphan timers
- [ ] Issues can be linked to epics via API + minimal UI
- [ ] Bulk status respects the state machine and writes history/events
- [ ] Automation notify consumer works; list/toggle available via gateway
- [ ] Member management policy reconciled; isolation tests green
- [ ] Event catalog published; core contract + SM/sprint/WIP/automation tests green
- [ ] No Phase 1 scope merged into these PRs

**When green:** update this file statuses to Done, then open Phase 1 backlog from the global strategy (P1-E1…P1-E8).

Phase 0 implementation landed in codebase (notification/WS/timer/epic/bulk/automation/permissions/catalog). Re-verify exit criteria in a running environment before starting Phase 1 coding.

---

## Out of scope for Phase 0

- Roadmap / Gantt / milestones
- Timesheets
- AI features
- New microservices
- Industry templates marketplace
- SSO / SCIM

If a PR claims “while we’re here” Phase 1+ work, reject it until Phase 0 exit criteria are met.

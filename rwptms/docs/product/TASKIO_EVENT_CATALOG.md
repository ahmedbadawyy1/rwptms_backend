# Taskio Event Catalog (Phase 0 canonical contracts)

**Version:** 0.1.0  
**Related:** [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md) §7 · [PHASE_0_IMPLEMENTATION_CHECKLIST.md](./PHASE_0_IMPLEMENTATION_CHECKLIST.md)

Every important domain event has **one canonical name**. Aliases are transitional and must be mapped in a single place (`ws-gateway` for realtime).

All payloads that fan out notifications, automation, or tenant-scoped work **must** include `organizationId` or `orgId` (prefer both during transition).

---

## Task / issue lifecycle

### `issue.status_changed` (canonical)

| Field | Type | Required |
|-------|------|----------|
| `issueId` | uuid | yes |
| `projectId` | uuid | yes |
| `orgId` | uuid | yes |
| `fromStatus` | string | yes |
| `toStatus` | string | yes |
| `userId` | uuid | yes |

- **Producers:** `task-svc` (`IssueService.applyStatusAndFieldsUpdate`, `transitionIssue`)
- **Consumers:** `project-svc` automation, `ws-gateway` → `issue:status_changed` + `task:status_changed`

### `task.status_changed` (alias / dual emit)

Same semantics; also emitted by `task-svc` for legacy consumers. Prefer `issue.status_changed` for new code.

### `task.comment_added` (canonical for notif)

| Field | Type | Required |
|-------|------|----------|
| `taskId` | uuid | yes |
| `commentId` | uuid | yes |
| `userId` | uuid | yes (commenter) |
| `assigneeId` | uuid | no (notify target) |
| `orgId` | uuid | yes |
| `projectId` | uuid | yes |

- **Producers:** `task-svc` `addComment`
- **Consumers:** `notif-svc` (`onTaskCommentAdded`), `ws-gateway` (`task:comment_added`)

Also emitted: `issue.comment_added`, `issue.commented` (realtime / automation).

### `task.overdue`

| Field | Type | Required |
|-------|------|----------|
| `taskId` | uuid | yes |
| `assigneeId` | uuid | yes (also accept `userId`) |
| `orgId` | uuid | yes (also accept `organizationId`) |
| `managerId` | uuid | no |

- **Producers:** `report-svc` cron `detectOverdueTasks`
- **Consumers:** `notif-svc` `onTaskOverdue`

---

## Time

### `time.close_open_sessions`

| Field | Type | Required |
|-------|------|----------|
| `taskId` | uuid | preferred |
| `userId` | uuid | preferred |
| `orgId` | uuid | preferred (enables worklog sync) |

At least one of `taskId` / `userId` required.

- **Producers:** `task-svc` archive; `time-svc` checkout
- **Consumers:** `time-svc` `onCloseOpenSessions`

### `time.task_session_ended`

Emitted after a timer is closed (stop timer or close-open-sessions).

---

## Automation

### `automation.notify`

| Field | Type | Required |
|-------|------|----------|
| `orgId` | uuid | yes |
| `projectId` | uuid | yes |
| `issueId` | uuid | no |
| `sprintId` | uuid | no |
| `audience` | string | no |
| `title` | string | no |
| `ruleName` | string | no |
| `targetUserIds` | uuid[] | yes (non-empty for delivery) |

- **Producers:** `project-svc` `AutomationService.executeAction`
- **Consumers:** `notif-svc` `onAutomationNotify`

### `task.mentioned`

| Field | Type | Required |
|-------|------|----------|
| `taskId` | uuid | yes |
| `mentionedUserId` | uuid | yes |
| `userId` | uuid | yes |
| `orgId` | uuid | yes |

- **Producers:** `task-svc` `addComment` (parses `@uuid` / `@[uuid]`)
- **Consumers:** `notif-svc` `onTaskMentioned`

### `task.watcher_notified`

| Field | Type | Required |
|-------|------|----------|
| `taskId` | uuid | yes |
| `watcherUserId` | uuid | yes |
| `userId` | uuid | yes |
| `orgId` | uuid | yes |
| `reason` | string | no |

- **Producers:** `task-svc` on comment
- **Consumers:** `notif-svc` `onTaskWatcherNotified`

### `sprint.cancelled` / `sprint.archived`

Emitted by `project-svc` cancel/archive sprint handlers.

---

## Timesheets (Phase 3)

### `timesheet.submitted`

| Field | Type | Required |
|-------|------|----------|
| `periodId` | uuid | yes |
| `userId` | uuid | yes |
| `orgId` | uuid | yes |
| `periodStart` | date | yes |
| `periodEnd` | date | yes |
| `totalSeconds` | number | yes |

- **Producers:** `time-svc` submit
- **Consumers:** `notif-svc` → managers (`timesheet_submitted`)

### `timesheet.approved` / `timesheet.rejected`

| Field | Type | Required |
|-------|------|----------|
| `periodId` | uuid | yes |
| `userId` | uuid | yes |
| `orgId` | uuid | yes |
| `reviewedBy` | uuid | yes |
| `managerNote` | string | no |
| `periodStart` / `periodEnd` | date | yes |

- **Producers:** `time-svc` approve/reject
- **Consumers:** `notif-svc` (`timesheet_reviewed`); approve also triggers task-svc freeze via NATS

### `timesheet.reopened`

| Field | Type | Required |
|-------|------|----------|
| `periodId` | uuid | yes |
| `userId` | uuid | yes |
| `orgId` | uuid | yes |
| `reopenedBy` | uuid | yes |
| `reason` | string | yes |

- **Producers:** `time-svc` reopen
- **Consumers:** `notif-svc` (`timesheet_reopened`); task-svc unfreeze

### `timesheet.reminder`

| Field | Type | Required |
|-------|------|----------|
| `periodId` | uuid | yes |
| `userId` | uuid | yes |
| `orgId` | uuid | yes |
| `dueWeekday` | number | yes |

- **Producers:** `time-svc` daily cron
- **Consumers:** `notif-svc` (`timesheet_reminder`)

---

## Contract testing

- Unit/integration tests should assert producer payloads include the required fields above.
- CI should fail when renaming events without updating this catalog and consumers.
- See `apps/notif-svc/src/phase0-event-contracts.spec.ts` for payload shape guards.

## Phase 1 HTTP surface (gateway)

- `GET /v1/projects/:id/epics/:epicId` — epic roll-up
- `GET /v1/projects/:id/epics/:epicId/children` — children page
- `GET|POST|PATCH|DELETE /v1/projects/:id/labels`
- `POST /v1/projects/sprints/:sprintId/cancel|archive`
- `GET /v1/projects/:id/reports/{burndown,velocity,cfd,workload}`
- `GET|POST|PATCH|DELETE /v1/projects/:id/views`
- `GET /v1/tasks/:id/watchers`
- Task list filters: `issueType`, `epicId`
- Task create/update: `startDate`, `customFields`, `issueType`, `epicId`

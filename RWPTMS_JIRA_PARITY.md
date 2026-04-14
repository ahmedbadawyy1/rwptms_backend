# RWPTMS vs Jira — Parity, Professional Task Backlog, and Roadmap

**Purpose.** Companion to [`RWPTMS_projects.md`](./RWPTMS_projects.md). This file turns **gaps vs Jira Software / Work Management** into **numbered, phased tasks** with **acceptance criteria** so engineering can execute and PMs can track status professionally.

**Scope.** Jira = common Cloud / Data Center capabilities for software and business projects—not every marketplace app or JSM unless noted.

---

## How to use this backlog

| Column / field | Meaning |
|----------------|---------|
| **Task ID** | Stable identifier; reference in PRs and release notes (`JP-110`). |
| **Phase** | **P0** foundation → **P1** core parity → **P2** differentiation → **P3** scale. |
| **Status** | `todo` \| `in_progress` \| `done` \| `blocked` (maintain in your tracker; optional column here). |
| **Spec** | Section in `RWPTMS_projects.md` (§). |

Work **in phase order** unless a task unblocks revenue or compliance out of band.

---

## Status legend (gap matrix)

| Tag | Meaning |
|-----|---------|
| **Spec** | Described in `RWPTMS_projects.md` |
| **Shipped** | In production in usable form |
| **Partial** | APIs or flows exist; polish or coverage incomplete |
| **Gap** | Not yet Jira-class; needs backlog tasks below |

### Summary gap matrix (update when tasks complete)

| Domain | Spec | Typical gap | Primary tasks |
|--------|------|---------------|---------------|
| Issue model | §2–3, §15 | Epic/version UX | JP-073–JP-074 |
| Workflow | §4 | Data-driven transitions | JP-020–JP-024 |
| Custom fields | §3.2 | Metadata + validation | JP-030–JP-031 |
| Permissions | §11 | Full matrix enforcement | JP-001–JP-004 |
| Boards | §5 | WIP, swimlanes, filters | JP-040–JP-043 |
| Backlog & sprint | §6–7 | Complete sprint wizard | JP-050–JP-053 |
| Search (RWQL) | §9 | Functions + ORDER BY | JP-060–JP-062 |
| Reporting | §8 | Widgets, exports | JP-070–JP-072 |
| Automation | §10 | Triggers + actions | JP-080–JP-084 |
| Notifications | §12 | Coverage + prefs | JP-090–JP-092 |
| Links | §14 | Full link types | JP-100–JP-101 |
| Realtime | §11 (tasks) | Client join | Shipped bridge; JP-110 |
| Time / agent | §12–13 | Suggestions + inbox | JP-120–JP-122 |
| Audit | — | Field-level history | JP-005 |
| Integrations | §10 | Webhooks catalog | JP-130–JP-131 |

---

## P0 — Trust, permissions, and observability (ship first)

These tasks make the system **safe and operable** for managers and production.

### JP-001 — Permission audit: gateway ↔ §11 matrix

- **Spec:** §11  
- **Deliverable:** Spreadsheet or markdown matrix listing **every** HTTP route under `/v1/projects/*` and `/v1/issues/*` (and related) with required **org role** and **project role**, aligned to §11.  
- **Acceptance:** No route undocumented; **Viewer** restrictions explicit where §11 says read-only.

### JP-002 — Enforce §11 on all project/issue mutations

- **Spec:** §11  
- **Deliverable:** Gateway (or service) returns **403** with stable `FORBIDDEN` when role cannot perform action (create issue, transition, sprint manage, automation toggle, etc.).  
- **Acceptance:** Automated tests or manual script covers each **high-risk** action row in §11.

### JP-003 — Consistent error contract for project/task NATS handlers

- **Spec:** —  
- **Deliverable:** Documented pattern for `RpcException` codes (`NOT_FOUND`, `FORBIDDEN`, `VALIDATION_ERROR`) for project-svc and task-svc; gateway maps to HTTP consistently.  
- **Acceptance:** No silent failures; clients can branch on `code`.

### JP-004 — Minimal issue activity log (audit trail)

- **Spec:** Implied by enterprise parity  
- **Deliverable:** Append-only **issue_activity** (or reuse history): `issue_id`, `actor_user_id`, `action`, `payload` JSON, `created_at`. Write on create/update/transition/comment/link.  
- **Acceptance:** Issue detail can show “who changed what and when” for core fields.

### JP-005 — Structured logging and metrics hooks

- **Spec:** —  
- **Deliverable:** Correlation id (or `requestId`) on gateway logs; counters or histograms for NATS handler latency and BullMQ queue depth (automation, exports).  
- **Acceptance:** On-call can answer “which service is slow?” from dashboards or logs.

---

## P1 — Jira-class delivery (core product)

**Workflow engine (data-driven)**

### JP-020 — Workflow definition storage per project

- **Spec:** §4.1–4.3  
- **Deliverable:** Persist workflows: statuses, transitions, optional **conditions** (role), **validators** (e.g. story points set), **post-functions** (notify, webhook). Seed **default** from §2.2.  
- **Acceptance:** Admin can change transitions without deployment; task-svc reads config to validate `transition_issue`.

### JP-021 — Transition API uses workflow config only

- **Spec:** §4  
- **Deliverable:** Reject illegal transitions per config; run validators before commit; append status history after success.  
- **Acceptance:** Unit tests for at least three transitions in §4.2 table.

### JP-022 — Per–issue-type workflow mapping

- **Spec:** §4.3  
- **Deliverable:** Map workflow to **issue type** (bug vs story), fallback to project default.  
- **Acceptance:** Bug and story can differ where configured.

### JP-023 — Resolution / “Won’t Do” semantics (optional field)

- **Spec:** §2.2, §4.2  
- **Deliverable:** If product needs Jira-like resolution, add `resolution` enum on issue when entering terminal statuses.  
- **Acceptance:** Filters and reports can distinguish fixed vs won’t fix if enabled.

**Custom fields**

### JP-030 — Custom field definitions (metadata)

- **Spec:** §3.2  
- **Deliverable:** `project_custom_field_definitions` (or JSON schema in project): name, type, required, options, default; validate writes to `issues.custom_fields`.  
- **Acceptance:** Admin UI/API can CRUD definitions; invalid payloads rejected.

### JP-031 — Field visibility / “screens” (phase 1)

- **Spec:** §3.2  
- **Deliverable:** Ordered list of field ids per **create** vs **edit** context (minimal).  
- **Acceptance:** Frontend can render fields from config only.

**Boards**

### JP-040 — WIP limits enforced server-side

- **Spec:** §5.2  
- **Deliverable:** On transition or rank, reject if column WIP exceeded (configurable strict vs warn).  
- **Acceptance:** Integration test: WIP 3, fourth issue blocked or warned per product rule.

### JP-041 — Swimlane + quick filter contract

- **Spec:** §5.2  
- **Deliverable:** Board JSON: `swimlaneType`, `quickFilters[]`; task list/search honors filter params for board view.  
- **Acceptance:** Same board config drives backlog + board API responses.

### JP-042 — Kanban vs Scrum mode flags

- **Spec:** §5.1  
- **Deliverable:** Project `type` scrum/kanban gates sprint UI and sprint-required APIs.  
- **Acceptance:** Kanban project does not require active sprint for board.

**Backlog and sprints**

### JP-050 — Complete sprint: server-side bulk moves

- **Spec:** §7.3  
- **Deliverable:** API accepts **incomplete issue strategy**: move to backlog, move to sprint X, or keep (documented). Updates `sprint_id`, `rank`, sprint status to completed, sets `velocity`.  
- **Acceptance:** Idempotent; no orphaned issues; emits `sprint.completed` after persist.

### JP-051 — Sprint retrospective storage

- **Spec:** §7.4  
- **Deliverable:** Columns or JSON on `sprints`: `retro_went_well`, `retro_improve` (or single `retrospective` JSON).  
- **Acceptance:** GET sprint returns retro after complete.

### JP-052 — Sprint report artifact on complete

- **Spec:** §7.4  
- **Deliverable:** Persist or generate sprint report payload (done vs incomplete lists, burndown snapshot ref).  
- **Acceptance:** Report API returns same data without recomputing from scratch only.

### JP-053 — Capacity vs planned points (read-only v1)

- **Spec:** §6.3  
- **Deliverable:** Expose sprint `capacity` vs sum of story points in sprint for UI.  
- **Acceptance:** Single NATS or HTTP response used by planning UI.

**Search (RWQL)**

### JP-060 — RWQL functions: `me()`, `activeSprint()`, dates

- **Spec:** §9.2  
- **Deliverable:** Parser/evaluator supports listed functions and relative dates (`-7d`, `today()`).  
- **Acceptance:** Golden tests for each example row in §9.2 (allow documented deviations).

### JP-061 — ORDER BY parity

- **Spec:** §9.2  
- **Deliverable:** `ORDER BY priority`, `created`, `updated`, `rank`, `dueDate` as documented.  
- **Acceptance:** Integration tests with mixed data.

### JP-062 — Saved filters (optional)

- **Spec:** §9  
- **Deliverable:** Store named RWQL per user/project.  
- **Acceptance:** List, apply, delete saved filters.

**Reporting**

### JP-070 — Project dashboard widget API

- **Spec:** §8.1  
- **Deliverable:** One aggregate endpoint (or small set) returning metrics for: open issues, done this week, avg cycle time, status donut, priority bar, recent activity feed.  
- **Acceptance:** Matches frontend widget layout; Redis or DB documented.

### JP-071 — Report export CSV

- **Spec:** §8, task 10  
- **Deliverable:** CSV export for burndown series, velocity table, workload rows.  
- **Acceptance:** UTF-8, headers, stream large responses.

### JP-072 — Epic and version report endpoints

- **Spec:** §8 table  
- **Deliverable:** `report.project.epic_progress` / version rollup (issues by epic/version, points).  
- **Acceptance:** Uses `epic_id` / version linkage from project-svc issues.

**Automation**

### JP-080 — Trigger: assignee changed

- **Spec:** §10.1  
- **Deliverable:** task-svc emits `issue.assignee_changed` (or extend `issue.updated` with discriminant); automation subscribes.  
- **Acceptance:** Rule fires only when assignee actually changes.

### JP-081 — Actions: add comment, create sub-task

- **Spec:** §10.3  
- **Deliverable:** `AutomationService` implements `add_comment`, `create_sub_task` via NATS/task APIs.  
- **Acceptance:** Idempotent keys or safe retry for BullMQ.

### JP-082 — Trigger: comment added

- **Spec:** §10.1  
- **Deliverable:** Emit `issue.comment_added` for automation (already may have comment path); wire to queue.  
- **Acceptance:** Template rule can run on comment.

### JP-083 — Automation rule validation API

- **Spec:** §10  
- **Deliverable:** Validate rule JSON before save; human-readable errors.  
- **Acceptance:** Invalid rules never reach queue processor.

**Notifications**

### JP-090 — Map §12 event list to notif-svc

- **Spec:** §12  
- **Deliverable:** Each row in §12 table has producer + template + channels (in-app/email).  
- **Acceptance:** Checklist in PR description for any new event.

### JP-091 — Per-project notification preferences

- **Spec:** §12.1  
- **Deliverable:** User settings: mute project, quiet hours, channel toggles per event type.  
- **Acceptance:** Preferences read in notif dispatcher.

### JP-092 — Email digest (optional P1.5)

- **Spec:** §12  
- **Deliverable:** Daily digest for users who opt in.  
- **Acceptance:** Unsubscribe link and idempotency.

**Issue model polish**

### JP-073 — Epic list and health endpoint

- **Spec:** §2, §8  
- **Deliverable:** Non-stub `LIST_EPICS` with aggregation (open issues, points) per epic.  
- **Acceptance:** Gateway exposes GET epics used by reports and board.

### JP-074 — Version/release linkage

- **Spec:** §6.2, §8  
- **Deliverable:** Issues link to `project_versions`; filters and reports use it.  
- **Acceptance:** Filter backlog by version in API.

**Links**

### JP-100 — Full link types from §14

- **Spec:** §14  
- **Deliverable:** Allow `duplicates`, `clones`, `requires` / `is_required_by` with validation; mirror rules where specified.  
- **Acceptance:** API rejects invalid cycles per link rules.

### JP-101 — Blocked-by automation (optional)

- **Spec:** §14, §10.4 template  
- **Deliverable:** Optional: auto `blocked` status when block link exists (feature flag).  
- **Acceptance:** Documented side effects.

---

## P2 — Differentiation (better than Jira *for RWPTMS*)

### JP-110 — Realtime: client contract documented

- **Spec:** §11 tasks, `RWPTMS_projects.md` task 11  
- **Deliverable:** Single doc: events, payloads, `project:join` / `leave`, reconnect strategy.  
- **Acceptance:** Frontend implements without guesswork.

### JP-111 — Realtime authZ on join (recommended)

- **Spec:** §11  
- **Deliverable:** Optional server check: only project members join `project:{id}` (NATS `GET_BY_ID` or cache).  
- **Acceptance:** Non-member cannot receive issue events.

### JP-120 — Agent time suggestions API (`task-svc`)

- **Spec:** §12 Cursor task  
- **Deliverable:** `suggestWorklogs(userId, date)` from agent activity; GET endpoint via gateway.  
- **Acceptance:** Returns non-overlapping blocks with durations; no auto-post without user confirm.

### JP-121 — Worklog source `agent_suggested`

- **Spec:** §13, §12  
- **Deliverable:** Worklog rows store source; UI shows badge.  
- **Acceptance:** Report can filter manual vs suggested.

### JP-122 — Time inbox bulk confirm API

- **Spec:** §12 Cursor task  
- **Deliverable:** Bulk POST worklogs from suggestions with validation.  
- **Acceptance:** Transactional or per-item errors returned clearly.

### JP-123 — Comm ↔ issue deep links (optional)

- **Spec:** —  
- **Deliverable:** Issue key in channel topic or pinned message URL pattern.  
- **Acceptance:** From comm, open project issue in one click.

---

## P3 — Scale and enterprise operations

### JP-140 — Large board performance

- **Spec:** —  
- **Deliverable:** Pagination or virtualized data contract for board columns; index review on `issues(project_id, status, rank)`.  
- **Acceptance:** Documented max issues per project before degradation.

### JP-141 — Report precompute or cache warming

- **Spec:** §8  
- **Deliverable:** Optional nightly job for heavy reports; invalidate on sprint complete.  
- **Acceptance:** p95 report latency under SLA for N projects.

### JP-142 — Multi-region / DR note (if applicable)

- **Spec:** —  
- **Deliverable:** Runbook: NATS, Postgres, Redis failure modes.  
- **Acceptance:** RPO/RTO stated for enterprise sales.

**Integrations**

### JP-130 — Outbound webhook catalog

- **Spec:** §10  
- **Deliverable:** Signed payloads (HMAC), retry policy, dead-letter queue for project webhooks.  
- **Acceptance:** Partner can verify signature and replay safely.

### JP-131 — Public API scope (if needed)

- **Spec:** —  
- **Deliverable:** API keys scoped to org/project; rate limits.  
- **Acceptance:** Separate from user JWT for automation tools.

---

## Definition of done — program-level (“professional”)

The program is **professionally competitive** with Jira Software for **internal delivery** when:

- [ ] **P0** tasks **JP-001–JP-005** are **done** (or documented waivers).  
- [ ] **P1** tasks for **workflow (JP-020–022)**, **complete sprint (JP-050)**, **RWQL (JP-060–061)**, **permissions (JP-002)** are **done**.  
- [ ] **Reporting** core charts have stable NATS/HTTP contracts and **JP-071** export for primary reports.  
- [ ] **Automation** covers **JP-080–082** for top customer templates.  
- [ ] **P2** **JP-120–122** shipped if “time + agent” is a marquee story.

“Better than Jira” is **measured** (time-to-log, board refresh latency, NPS)—not asserted by feature count.

---

## Where RWPTMS is designed to exceed stock Jira

| Theme | Task anchor |
|--------|-------------|
| Workforce + issues unified | JP-120–122, time tracking §13 |
| Agent-informed worklogs | JP-120–121 |
| Comm beside work | JP-123 |
| Realtime boards | JP-110–111, §11 |
| Operate your stack | JP-005, JP-142 |

---

## Maintenance

1. When a **task** ships, change its status in your tracker and optionally add `**done**` and date in this file (or stop duplicating—single source of truth in Jira/Linear/GitHub Projects).  
2. Refresh the **Summary gap matrix** table when a domain moves from Partial → Shipped.  
3. **`RWPTMS_projects.md`** remains the **functional spec**; this file is the **professional backlog + Jira benchmark**.

**Document version:** 2.0 — March 2026

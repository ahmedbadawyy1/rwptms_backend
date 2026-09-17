# Taskio Global Product Strategy and World-Class Roadmap

**Status:** Approved product direction (documentation)  
**Baseline:** PM system analysis + existing services (`project-svc`, `task-svc`, `time-svc`, `agent-svc`, `report-svc`, `notif-svc`, `ws-gateway`, `comm-svc`, `meeting-svc`, `billing-svc`, `compliance-svc`, `auth-svc`, `user-svc`)  
**Binding rules:** [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md)  
**Phase 0 execution:** [PHASE_0_IMPLEMENTATION_CHECKLIST.md](./PHASE_0_IMPLEMENTATION_CHECKLIST.md)  
**Phase 1 backlog:** [PHASE_1_IMPLEMENTATION_BACKLOG.md](./PHASE_1_IMPLEMENTATION_BACKLOG.md)  
**Phase 2 backlog:** [PHASE_2_IMPLEMENTATION_BACKLOG.md](./PHASE_2_IMPLEMENTATION_BACKLOG.md)  
**Phase 3 backlog:** [PHASE_3_IMPLEMENTATION_BACKLOG.md](./PHASE_3_IMPLEMENTATION_BACKLOG.md) · Portal FE: [../frontend/12-TIME-PHASE-3-PORTAL-HANDOFF.md](../frontend/12-TIME-PHASE-3-PORTAL-HANDOFF.md)  
**Event catalog:** [TASKIO_EVENT_CATALOG.md](./TASKIO_EVENT_CATALOG.md)

**Hard rules**

1. No major feature expansion before Phase 0 reliability is done.  
2. No new microservices unless the domain cannot fit an existing owner.  
3. Taskio is not a Jira clone — it is an Accountable Work Platform.

---

## PART 1 — Global product strategy

### 1. Vision

Taskio is the **accountable work operating system**: one platform where plans, people, time, progress, and outcomes stay connected—so teams deliver with clarity and leaders manage with evidence.

### 2. Mission

Help organizations turn work commitments into measurable delivery by unifying project/work management with actual time, workforce productivity, and AI work intelligence.

### 3. Target customers

Software teams, startups, SMEs, enterprises, agencies, marketing/ops, construction, professional services, remote-first orgs, and government teams that need auditability and controlled collaboration.

### 4. ICP (ideal customer profile)

- **Primary ICP:** Mid-market orgs (20–500 people) that sell or deliver work by the hour / milestone and already feel pain from “Jira/Asana for plans” + “separate tool for time/productivity.”
- **Secondary ICP:** Agencies and professional services needing planned vs actual, utilization, and client-safe visibility.
- **Expansion ICP:** Enterprises needing SSO/SCIM, residency, audit; regulated ops needing evidence of who did what, when.

### 5. Main customer problems

- Plans drift from reality (status theater without time truth).
- Tool sprawl (PM + time + chat + sheets).
- Unclear capacity → overcommit and burnout.
- Weak evidence for billing, compliance, and performance.
- Reporting is manual and late.
- AI features elsewhere are chat toys, not grounded in org work data.

### 6. Why choose Taskio

One tenant-scoped loop: **commit → assign → track actual time/activity → update progress → see capacity/health → act with AI recommendations**—already partially present in architecture (`task-svc` issues, `time-svc` sessions/timers, `agent-svc` activity, `report-svc` productivity/agile).

### 7. Main competitors

- **Dev PM:** Jira, Linear, Azure DevOps
- **Work OS:** Asana, Monday, ClickUp, Notion
- **Time/workforce:** Hubstaff, Time Doctor, Harvest, Clockify
- **AI layer:** emerging AI PMs bolted onto boards

### 8. Differentiation (validated)

**Taskio = Planned Work + Actual Time + Workforce Signal + Work Intelligence (AI)**

Not “Jira with timers.” Positioning wedge:

- Jira/Linear win issue workflow UX but are weak on **proof of work**.
- Hubstaff wins monitoring but is weak as a **delivery system**.
- ClickUp/Monday win breadth but shallow **time ↔ issue ↔ capacity truth**.

Defensible combo (already scaffolded): issue graph + timers/worklogs + desktop agent activity + report aggregates + (later) AI over that graph.

### 9. Defensible advantages

- Closed-loop data model across services (not a bolt-on tracker).
- Agent + screenshots + sessions already in stack.
- Org/project dual permission model ready for enterprise hardening.
- Billing/tenant model already SaaS-native.
- Event-driven spine (NATS + ws-gateway) for realtime + automation + AI triggers.

### 10. Product positioning

- **Category:** Accountable Work Platform (AWP)
- **One-liner:** Taskio makes work plans honest—by connecting every commitment to real time, real capacity, and intelligent foresight.
- **Not:** another project management tool / Jira clone.

```text
Planned Work
    → Assigned Work
    → Actual Time / Activity
    → Task & Project Progress
    → Team Capacity
    → Project Health / Risk
    → AI Work Intelligence
    → back into planning
```

---

## PART 2 — Product module architecture

**Service ownership**

| Domain | Owner |
|--------|--------|
| Containers, boards, sprints, automation policy, templates | `project-svc` |
| Work items | `task-svc` |
| Attendance, timers, timesheets | `time-svc` |
| Activity truth | `agent-svc` |
| Aggregates / charts | `report-svc` |
| Fan-out | `notif-svc` |
| Realtime | `ws-gateway` |
| Collaboration adjacency | `comm-svc`, `meeting-svc` |
| Platform | `auth-svc`, `user-svc`, `billing-svc`, `compliance-svc` |

MVP = Phase 0–2. Advanced = Phase 3–5.

### 1. Organization and Workspace

- **Purpose:** Tenant boundary (Organization = workspace).
- **Users:** Org admins, IT.
- **Core:** org, teams, members, roles, branding, plan seats.
- **Entities:** Organization, Team, Membership (`user-svc` / `auth-svc`).
- **MVP:** reliable org isolation + member invite.
- **Advanced:** multi-org portfolio, SCIM.
- **Owner:** `user-svc` + `auth-svc` + `billing-svc`.

### 2. Project Management

- **Purpose:** Delivery containers with members, boards, workflows.
- **Users:** PMs, leads.
- **Core:** CRUD, archive, members/teams, default board, columns, WIP, templates.
- **Owner:** `project-svc`.
- **MVP:** templates fidelity + permissions parity.
- **Advanced:** multi-board, phases.

### 3. Work Items

- **Purpose:** Typed work graph (epic / story / task / bug / subtask + custom types).
- **Users:** all contributors.
- **Core:** hierarchy (`epicId`, `parentId`), links/deps, labels, custom fields, watchers, mentions, activity.
- **Entities:** Issue (+ links, comments, attachments, watchers, labels).
- **Owner:** `task-svc` (+ gateway DTOs).
- **MVP:** wire epic assign + `issueType` parity + mentions.
- **Advanced:** configurable type schemes per project.

### 4. Scrum

- **Purpose:** Time-boxed delivery.
- **Core:** backlog, sprint CRUD / start / complete / cancel, story points, burndown / velocity.
- **Owner:** `project-svc` (sprints) + `task-svc` (membership) + `report-svc` (charts).
- **MVP:** gateway + UI for charts; sprint cancel.
- **Advanced:** commitment vs completed analytics, forecasting.

### 5. Kanban

- **Purpose:** Continuous flow.
- **Core:** DnD, WIP, CFD, aging.
- **MVP:** existing board solid; expose CFD.
- **Advanced:** multi-board APIs (schema ready).

### 6. Workflow Engine

- **Purpose:** Valid status transitions + history.
- **Owner:** `task-svc` state machine + project workflow config.
- **MVP:** bulk updates must use state machine; activity always written.
- **Advanced:** conditions / validators / post-functions via automation.

### 7. Time Tracking

- **Purpose:** Actual effort on work.
- **Core:** timers, worklogs, check-in/out, close-on-archive.
- **Owner:** `time-svc` ↔ `task-svc` worklogs.
- **MVP:** consume `time.close_open_sessions`.
- **Advanced:** billable flags, client rates.

### 8. Timesheets

- **Purpose:** Period submission and approval.
- **Owner:** `time-svc` (+ `report-svc` rollups).
- **MVP:** weekly sheet from worklogs.
- **Advanced:** approvals, lock periods, payroll export.

### 9. Workforce Productivity

- **Purpose:** Active / idle / app categories from agent.
- **Owner:** `agent-svc` + `report-svc`.
- **MVP:** reliable live activity + org reports.
- **Advanced:** benchmarks, coaching insights (privacy-gated).

### 10. Resource and Capacity Planning

- **Purpose:** Who can take what, when.
- **Owner:** `report-svc` aggregates + `project-svc` assignments; later capacity entities in project/time.
- **MVP:** expose workload API via gateway + UI.
- **Advanced:** allocation calendar, skills, soft/hard booking.

### 11. Roadmap and Portfolio

- **Purpose:** Cross-epic / version / time planning.
- **Owner:** `project-svc` (versions / milestones) + `task-svc` (epics) + `report-svc` views.
- **MVP:** epic roadmap by dates.
- **Advanced:** multi-project portfolio health.

### 12. Gantt and Scheduling

- **Purpose:** Schedule from deps + dates.
- **Owner:** `task-svc` schedule data + portal Gantt; later scheduling engine in task/report.
- **MVP:** Gantt over existing schedule payload.
- **Advanced:** FS / SS / FF, critical path.

### 13. Collaboration

- **Purpose:** Discuss and meet in context of work.
- **Owner:** `task-svc` comments; `meeting-svc`; `comm-svc`.
- **MVP:** mentions + watchers notify.
- **Advanced:** project channels linked to issues.

### 14. Notifications

- **Purpose:** Reliable in-app / email / push from typed events.
- **Owner:** `notif-svc`.
- **MVP:** fix payload contracts.
- **Advanced:** digests, smart mute, SLA alerts.

### 15. Automation

- **Purpose:** If-this-then-that on work events.
- **Owner:** `project-svc` automation + Redis queue + notif consumer.
- **MVP:** HTTP list/toggle + `automation.notify` consumer.
- **Advanced:** richer actions, templates marketplace.

### 16. Reporting and Analytics

- **Purpose:** Single analytics brain.
- **Owner:** `report-svc` only (no duplicate SQL in portal).
- **MVP:** gateway for `report.project.*`.
- **Advanced:** NL analytics (Phase 4), exec packs.

### 17. AI Work Intelligence

- **Purpose:** Recommendations and summaries over the closed loop.
- **Owner:** Prefer `report-svc` + shared `ai` package in libs first; only split `ai-svc` if latency/isolation demands it in Phase 4.
- **MVP:** summaries + risk from structured metrics.
- **Advanced:** sprint planner, NL query, autopilot with human approval.

### 18. Templates

- **Purpose:** Fast project bootstrap by industry.
- **Owner:** `project-svc`.
- **MVP:** apply columns / types / workflows fully.
- **Advanced:** industry pack marketplace (Phase 5).

### 19. Integrations

- **Purpose:** Git, Slack, calendar, accounting.
- **Owner:** gateway webhooks + per-domain services.
- **MVP:** harden task webhooks.
- **Advanced:** public API + OAuth apps.

### 20. Enterprise Administration

- **Purpose:** Security, compliance, scale.
- **Owner:** auth / compliance / admin / platform / billing.
- **MVP:** audit completeness + RBAC consistency.
- **Advanced:** SSO / SCIM / residency.

---

## PART 3 — Work Intelligence layer

**Loop:** Planned → Assigned → Actual time → Progress → Dependencies → Capacity → Project progress → Business results.

### Core intelligence features

- Planned vs actual scope / points / dates
- Estimated vs actual time
- Workload / utilization / bottlenecks
- Sprint risk / project delay prediction
- Project health score
- AI summaries, prioritization, planning, NL analytics

### AI feature contract (every AI item)

| Dimension | Standard |
|-----------|----------|
| Input | Tenant-scoped issues, sprints, worklogs, agent aggregates, deps, membership — never cross-tenant |
| Processing | Deterministic metrics first; LLM only on redacted/structured summaries; model calls logged |
| Output | Structured recommendations + natural language; confidence + links to source issues |
| User value | Faster decisions, fewer surprises, less status writing |
| Privacy | No raw screenshots into LLM by default; activity titles optional/org-policy; PII scrubbing |
| Security | Org admin AI policy; key vault; prompt injection defenses; rate limits |
| Human approval | Any write-action requires explicit confirm; read-only summaries may auto-run under policy |

**Representative AI specs**

- **AI project summary:** inputs = open issues, burndown, overdue, blockers, time burn; output = weekly narrative + risks; approval = none (read).
- **AI sprint planner:** inputs = backlog ranks, points, velocity, capacity; output = proposed sprint set; approval = **required** before apply.
- **AI risk detection:** inputs = slip trends, WIP violations, dep chains; output = risk cards; approval = none.
- **NL analytics:** inputs = question + allowed report tools; output = chart/table + citation; approval = none; tool-only answers (no free SQL).

---

## PART 4 — Phased roadmap

### PHASE 0 — Core reliability (gate)

Fix analysis P0s before any major feature. See [PHASE_0_IMPLEMENTATION_CHECKLIST.md](./PHASE_0_IMPLEMENTATION_CHECKLIST.md).

**Exit criteria:** notifications fire; board realtime works; timers close on checkout/archive; epics linkable; bulk respects workflow; automation notify works; isolation tests green.

### PHASE 1 — Professional PM

Complete work-item hierarchy, deps, custom fields, labels, watchers, mentions, Scrum analytics UI, automation UX, templates fidelity, agile reports via gateway.

### PHASE 2 — Planning and resources

Roadmap, milestones, Gantt UI, scheduling basics, capacity/workload UI, project health, lightweight risk register.

### PHASE 3 — Time and workforce intelligence

Timesheets + approval, planned vs actual, utilization, cost/profitability hooks, productivity analytics productized.

### PHASE 4 — AI Work Intelligence

AI PM / sprint / prioritization / risk / summaries / workload / NL analytics / status reports — with approval gates for writes.

### PHASE 5 — Global platform

Industry templates, marketplace, integrations, public API / developer platform, SSO / SCIM, advanced audit, residency, multi-region, compliance packs.

---

## PART 5 — Prioritization method

Score each epic with **RICE** (Reach × Impact × Confidence / Effort) and add strategic weight if the feature strengthens Planned ↔ Actual ↔ Intelligence.

| Class | Meaning |
|-------|---------|
| **P0** | Phase 0 reliability + epic linking (sold but broken) |
| **P1** | Phase 1 professional PM + gateway reports / automation |
| **P2** | Phase 2 planning / resources |
| **P3** | Phase 3–5 (time intelligence → AI → global), sequenced by dependency |

**Build-first order:** Trust → Complete delivery system → Planning → Monetize time truth → AI on clean data → Enterprise distribution.

AI before clean events/time would hallucinate and burn brand.

---

## PART 6 — Epic breakdown

### PHASE 0 epics

See detailed checklist: [PHASE_0_IMPLEMENTATION_CHECKLIST.md](./PHASE_0_IMPLEMENTATION_CHECKLIST.md).

- **P0-E1** Notification contract repair
- **P0-E2** Realtime status events
- **P0-E3** Timer lifecycle integrity
- **P0-E4** Epic linking API
- **P0-E5** State machine on bulk
- **P0-E6** Automation notify + list/toggle HTTP
- **P0-E7** Permission + tenant hardening
- **P0-E8** Event catalog + core tests

### PHASE 1 epics (P1)

- **P1-E1** Complete hierarchy UX — epic rollup, story points rollup, subtask rules, bug type UX
- **P1-E2** Dependencies completeness — link DTO parity, blocker indicators on board
- **P1-E3** Custom fields + labels — ProjectLabel CRUD; expose `startDate` / customFields end-to-end
- **P1-E4** Watchers + @mentions — parse mentions → notif; watchers on get + notify
- **P1-E5** Scrum professional — sprint cancel/archive HTTP+UI; burndown/velocity/CFD in portal via gateway
- **P1-E6** Automation UX — rule builder v1 (status/assign/notify)
- **P1-E7** Templates fidelity — `createFromTemplate` applies columns/types/workflow
- **P1-E8** Saved views — wire `report-svc` saved_views into PM issue list

Each feature expands to: User story + AC + BE / DB / API / FE / Event / Test tasks.

### PHASE 2 epics (P2)

See detailed backlog: [PHASE_2_IMPLEMENTATION_BACKLOG.md](./PHASE_2_IMPLEMENTATION_BACKLOG.md). Portal FE: [../frontend/09-PM-PHASE-2-PORTAL-HANDOFF.md](../frontend/09-PM-PHASE-2-PORTAL-HANDOFF.md).

- **P2-E1** Milestones entity + CRUD
- **P2-E2** Risk register (lightweight)
- **P2-E3** Roadmap (epics/versions/milestones timeline)
- **P2-E4** Gantt from enriched schedule API
- **P2-E5** Critical path v1 (dependency longest path)
- **P2-E6** Capacity/workload gateway + UI
- **P2-E7** Project health score (`report-svc`)
- **P2-E8** Versions update + start dates

### PHASE 3 epics

- Timesheet period + submit
- Approval workflow
- Planned vs actual dashboards
- Utilization / cost / profitability (rate cards optional)
- Productized productivity analytics (privacy modes)

### PHASE 4 epics

- AI summaries, risk, prioritization, sprint planner (approve-to-apply), workload recommendations, NL analytics, auto status report

### PHASE 5 epics

- Industry templates + marketplace
- Public API + webhooks + OAuth apps
- SSO (SAML/OIDC), SCIM
- Advanced audit, retention, residency, multi-region
- Compliance packs (GDPR tooling)

---

## PART 7 — Technical architecture

```text
Portal SPA ──► gateway ──► project-svc / task-svc / time-svc / report-svc / agent-svc
Portal SPA ──► ws-gateway
Services ◄──► NATS ◄──► notif-svc, ws-gateway, time-svc consumers
agent-svc ──► report-svc
```

**Owning service map (new work)**

- Hierarchy / custom fields / mentions → `task-svc`
- Boards / sprints / templates / automation / milestones → `project-svc`
- Timers / timesheets → `time-svc`
- Charts / health / utilization / AI metrics → `report-svc`
- Activity → `agent-svc`
- Fan-out → `notif-svc`
- Realtime → `ws-gateway`
- Chat channels → `comm-svc` (Phase 2+/5)
- SSO / SCIM → `auth-svc` (+ `compliance-svc`)

Every feature must specify: owning service, DB, API, events, consumers, cache (Redis), permissions, `organizationId` isolation, metrics/traces, tests.

---

## PART 8 — Database evolution (by phase)

- **P0:** minimal schema; mostly contract fixes; verify indexes on `sprint_id+rank`, `epic_id`, `due_date`
- **P1:** custom field definitions; labels tables if stubby; mention indexes; saved view FKs
- **P2:** milestones; roadmap pins; risk; optional allocation
- **P3:** `timesheet_period`, `timesheet_entry`, approval; `rate_card`
- **P4:** `ai_suggestion`, `ai_run_audit` (prompts redacted)
- **P5:** `oauth_app`, SCIM mappings, residency region flags

**Strategy:** additive migrations, expand/contract, dual-read when renaming events; never break tenant column filters.

---

## PART 9 — API contracts (major patterns)

Canonical style: gateway `/v1/...`, envelope `{ success, data }`, JWT org context.

**Examples (Phase 0–1)**

- `PATCH /v1/tasks/:id` — body includes `epicId`, `issueType`, `parentId`; permission project member write; validate same project; emit `issue.updated`
- `GET /v1/projects/:id/reports/burndown` — proxies `report-svc`; permission view; cached
- `GET` / `PATCH /v1/projects/:id/automations` — list/toggle
- `POST /v1/time/timesheets/:periodId/submit` (Phase 3)

Each endpoint documents: validation, permission, events, errors (`400` validation, `403` capability, `404` cross-tenant as not found).

---

## PART 10 — Frontend information architecture

Portal IA (`portal/rwptms-portal`):

- Dashboard (my work + health)
- Projects → Project Hub: Backlog, Board, Sprint, Roadmap, Gantt, Calendar, Automations, Settings
- My Work
- Timesheets (P3)
- Workload (P2)
- Reports
- AI (P4)
- Org Settings (members, SSO later)

Per screen define: user goal, components, queries, actions, permissions, empty / loading / error — required on every FE task.

---

## PART 11 — Security and enterprise

- Tenant isolation: `organizationId` on every query/path
- RBAC: org roles + project capabilities reconciled at gateway
- Phase 5: SSO SAML/OIDC, SCIM, advanced audit, encryption at rest/in transit, residency, GDPR export/delete, retention, backup/DR
- AI: org policy, no cross-tenant prompts, human approval for mutations

---

## PART 12 — Quality and reliability

Mandatory per epic:

- Unit (domain rules)
- Integration (service + DB)
- NATS contract tests
- Gateway permission tests
- FE tests for critical flows
- Isolation tests (two-org fixtures)
- WS tests for realtime
- Expand/contract tests for migrations
- Load tests before Phase 5 multi-region

Phase 0 replaces Hello World e2e stubs with meaningful coverage.

---

## PART 13 — Path summary

### What to build first

Phase 0 reliability + epic linking — sold capabilities are broken at seams (notifications, WS, timers, epics, bulk SM, automation notify).

### Why

Without trust and a complete work graph, planning / AI / enterprise features amplify garbage and fail competitively.

### How features connect

Work items and workflows feed time and agent signals → `report-svc` health/capacity → AI recommendations → back into planning — **Accountable Work Platform**, not a board clone.

### Path from codebase to world-class

1. Fix contracts (P0)
2. Finish professional PM surface (P1)
3. Add planning/resources (P2)
4. Productize time/workforce economics (P3)
5. AI on clean loop (P4)
6. Global distribution/compliance (P5)

### Risks

- Boiling the ocean into Jira-clone scope → differentiator filter on every epic
- AI before data quality → Phase gate
- Permission dual-layer confusion → P0-E7
- Report SQL in frontend → `report-svc` only
- New microservices sprawl → ownership map

### Release plan (indicative)

| Release | Scope |
|---------|--------|
| **R0** | Reliability patch train (internal) |
| **R1** | Professional PM GA |
| **R2** | Planning & workload GA |
| **R3** | Timesheets & utilization GA |
| **R4** | AI Work Intelligence beta → GA with approval gates |
| **R5** | Enterprise & developer platform GA |

---

## Document control

- Do not implement Phase 1+ until Phase 0 checklist is green.
- Agents and developers must also follow [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md).
- Execute Phase 0 only after explicit implementation go-ahead, using the Phase 0 checklist.

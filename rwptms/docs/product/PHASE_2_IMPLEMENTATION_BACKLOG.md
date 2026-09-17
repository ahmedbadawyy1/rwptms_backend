# Phase 2 — Planning and Resources Backlog

**Depends on:** Phase 0–1 complete (backend + portal)  
**Strategy:** [TASKIO_GLOBAL_PRODUCT_STRATEGY.md](./TASKIO_GLOBAL_PRODUCT_STRATEGY.md)  
**Principles:** [TASKIO_PRODUCT_PRINCIPLES.md](./TASKIO_PRODUCT_PRINCIPLES.md)  
**Portal FE handoff:** [../frontend/09-PM-PHASE-2-PORTAL-HANDOFF.md](../frontend/09-PM-PHASE-2-PORTAL-HANDOFF.md)

**Rule:** Phase 2 exit accepted (portal PASS WITH GAPS). Phase 3 backend is implemented — see [PHASE_3_IMPLEMENTATION_BACKLOG.md](./PHASE_3_IMPLEMENTATION_BACKLOG.md).

---

## Tracking

| Epic | Title | Owner services | Status |
|------|-------|----------------|--------|
| P2-E1 | Milestones | `project-svc`, `gateway`, portal | Backend done |
| P2-E2 | Risk register | `project-svc`, `gateway`, portal | Backend done |
| P2-E3 | Roadmap timeline | `project-svc`, `task-svc`, `gateway`, portal | Backend done |
| P2-E4 | Gantt / schedule enrichment | `task-svc`, `gateway`, portal | Backend done |
| P2-E5 | Critical path v1 | `task-svc`, `gateway`, portal | Backend done |
| P2-E6 | Capacity vs workload | `project-svc`, `report-svc`, `gateway`, portal | Backend done |
| P2-E7 | Project health score | `report-svc`, `gateway`, portal | Backend done |
| P2-E8 | Versions update + start dates | `project-svc`, `gateway`, portal | Backend done |

---

## Audit (existing before Phase 2)

| Capability | Before | After |
|------------|--------|-------|
| `GET /v1/tasks/schedule` | Flat dated bars | Hierarchical `tree`, deps, milestones, baselines, progress |
| Roadmap | — | Epics + versions + milestones + epic deps + progress |
| Versions | List + create only | Update/delete + `startDate` |
| Workload | `GET …/reports/workload` | Unchanged; capacity is separate |
| Baselines | Missing | `baseline_*` columns + capture API |

---

## P2-E1 — Milestones

### Acceptance criteria

- [x] CRUD under project with org isolation
- [x] Statuses: `planned | at_risk | achieved | missed | cancelled`
- [x] Target date + sort order
- [ ] Portal milestones list on roadmap / settings

### API

- `GET/POST /v1/projects/:id/milestones`
- `PATCH/DELETE /v1/projects/:id/milestones/:milestoneId`

### Migration

- `project_milestones` table (`1753000000000-Phase2PlanningResources`)

---

## P2-E2 — Risk register

### Acceptance criteria

- [x] Lightweight risk entity (title, probability, impact, status, owner, mitigation, related issue)
- [x] CRUD + org/project isolation
- [ ] Portal risk table on project settings / health drawer

### API

- `GET/POST /v1/projects/:id/risks`
- `PATCH/DELETE /v1/projects/:id/risks/:riskId`

---

## P2-E3 — Roadmap

### Acceptance criteria

- [x] Single aggregate: epics + versions + milestones
- [x] Optional `from` / `to` date filters
- [x] Epic progress (`progressPct` from child done ratio)
- [x] Epic↔epic dependency edges (`dependencies` via issue links)
- [ ] Portal swimlane / timeline UI

### API

- `GET /v1/projects/:id/roadmap?from=&to=`

Response includes `dependencies: [{ fromId, toId, linkType: 'blocks' }]` among epics (use existing issue link `blocks` / `is_blocked_by` between epic issues).

---

## P2-E4 — Gantt / schedule

### Acceptance criteria

- [x] Flat `data` bars + hierarchical `tree` (epic → children → subtasks)
- [x] Dependency edges (`blocks` normalized)
- [x] Progress %, duration, baselines, actual start/end
- [x] Project milestones overlaid on schedule payload
- [x] Capture baselines API
- [ ] Portal Gantt using `tree` + dependencies + milestones + critical path

### API

- `GET /v1/tasks/schedule?projectId=&from=&to=&includeUndated=`
- `POST /v1/tasks/baselines/capture` `{ projectId, issueIds? }`
- `PATCH /v1/tasks/:id` may set `baselineStartDate` / `baselineDueDate`

Response shape:

```json
{
  "data": [ { "id", "key", "title", "startDate", "dueDate", "baselineStartDate", "baselineDueDate", "actualStartDate", "actualEndDate", "durationDays", "progressPct", "issueType", "epicId", "parentId", "…" } ],
  "tree": [ { "…", "children": [ ] } ],
  "dependencies": [ { "fromId", "toId", "linkType": "blocks" } ],
  "milestones": [ { "id", "name", "targetDate", "status", "kind": "milestone" } ],
  "meta": { "projectId", "hierarchical": true, "issueCount": 12 }
}
```

---

## P2-E5 — Critical path

### Acceptance criteria

- [x] Longest path over `blocks` / `is_blocked_by` among open (else all) issues
- [x] Duration from dates → original estimate → story points → 1 day
- [ ] Portal highlight on Gantt

### API

- `GET /v1/tasks/critical-path?projectId=`

---

## P2-E6 — Capacity

### Acceptance criteria

- [x] Active (or selected) sprint capacity vs committed story points
- [x] Utilization % + remaining capacity
- [ ] Portal capacity strip next to workload chart

### API

- `GET /v1/projects/:id/capacity?sprintId=`
- Existing: `GET /v1/projects/:id/reports/workload`

---

## P2-E7 — Project health

### Acceptance criteria

- [x] Score 0–100 + grade (`healthy|watch|at_risk|critical`)
- [x] Factors: completion, overdue, blocked, risks, milestones
- [ ] Portal health badge on project overview

### API

- `GET /v1/projects/:id/reports/health`

---

## P2-E8 — Versions

### Acceptance criteria

- [x] Update / delete version
- [x] Optional `startDate` for roadmap bars
- [ ] Portal version editor on roadmap

### API

- `PATCH/DELETE /v1/projects/:id/versions/:versionId`

---

## Exit criteria

1. Migration applied on projects DB.
2. All Phase 2 HTTP routes return envelope `{ success, data }` with tenant isolation.
3. Portal handoff doc implemented (FE) with Gantt, roadmap, health, risks, capacity.
4. No Phase 3 timesheet work started until this exit is green.

---

## Ops

```bash
pnpm migration:run:project-svc
# or local DATABASE_SYNC=true for entities only (not recommended for shared DBs)
```

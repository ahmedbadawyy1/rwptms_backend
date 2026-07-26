# PM Portal Completeness — Phases 0–2 (match backend)

**Status:** Backend Phases 0–2 complete. This doc is the **single FE checklist** so the portal matches backend professionalism (Jira-class Accountable Work Platform).

| Doc | Use for |
|-----|---------|
| [08-PM-PHASE-0-1-PORTAL-HANDOFF.md](./08-PM-PHASE-0-1-PORTAL-HANDOFF.md) | Epics, board WS, labels, mentions, sprints, reports, automations, views |
| [09-PM-PHASE-2-PORTAL-HANDOFF.md](./09-PM-PHASE-2-PORTAL-HANDOFF.md) | Roadmap, Gantt, milestones, risks, capacity, health, baselines |
| [10-PM-SUBTASKS-PORTAL-HANDOFF.md](./10-PM-SUBTASKS-PORTAL-HANDOFF.md) | Subtask create / hierarchy UX |
| **This file** | End-to-end “is the portal complete?” gate |

**Out of scope until Phase 3:** timesheets, utilization billing, AI.

---

## 1. Hierarchy (must match backend)

```text
Epic
 └── Story | Task | Bug     ← Add subtask here only
      └── Subtask           ← one level; no nest
```

| Rule | Backend | Portal |
|------|---------|--------|
| Subtask needs `parentTaskId` | Enforced | Create only from parent panel |
| Parent = story/task/bug only | Enforced | Hide Add subtask on epic & subtask |
| No subtask → subtask | Enforced | Do not show Add subtask on subtask |
| Inherit sprint from parent | Yes | Read-only sprint on create |
| Inherit `epicId` from parent if omitted | Yes | Still send `epicId` when known |

Error to handle: `Subtask cannot be nested under another subtask…`

---

## 2. Custom fields — correct URL

| Canonical | Alias (both work) |
|-----------|-------------------|
| `GET/POST /v1/projects/:id/fields` | `…/field-definitions` |
| `PATCH/DELETE /v1/projects/:id/fields/:fieldId` | `…/field-definitions/:fieldId` |

Prefer **`/fields`** in new code. Alias removes the 404 spam from older portal builds.

---

## 3. Roadmap vs Gantt (complete)

| Surface | API | Must show |
|---------|-----|-----------|
| Roadmap | `GET …/roadmap` | Epics (incl. undated + `dateSource`), versions, milestones, epic deps, `progressPct` |
| Gantt | `GET …/tasks/schedule` | Prefer `tree`; deps; milestones ◆; **versions**; assignee.displayName; baselines; statusCategory colors |
| Critical path | `GET …/tasks/critical-path?projectId=` | Toggle highlight |
| Capture baseline | `POST …/tasks/baselines/capture` | Button after planning freeze |

Do **not** put subtasks on Roadmap. Nest them only on Gantt/backlog under parent.

---

## 4. Create Task modal (professional)

| Type offered | Where |
|--------------|--------|
| Epic | Epics hub / create with type epic |
| Story, Task, Bug | Global create + board |
| **Subtask** | **Only** parent detail → Add subtask |

---

## 5. Phase 0–1 screens (complete if…)

- [ ] Board listens to `issue:status_changed` / `task:status_changed` + room join
- [ ] Blocked badge from `isBlocked`
- [ ] Epic hub with roll-up (`childCount`, `doneCount`, `storyPointsSum`, `progressPct`)
- [ ] Labels CRUD → `/labels`
- [ ] Fields CRUD → `/fields` (or alias)
- [ ] Mentions `@[uuid]` in comments
- [ ] Watchers list on task panel
- [ ] Sprint cancel / archive
- [ ] Reports: burndown, velocity, CFD, workload
- [ ] Automations list/toggle/create
- [ ] Template picker on create project
- [ ] Saved views on backlog

---

## 6. Phase 2 screens (complete if…)

- [ ] Roadmap timeline with epics / versions / milestones / deps
- [ ] Milestone CRUD modal
- [ ] Risk register
- [ ] Gantt with tree, legend, today line, critical path, capture baseline
- [ ] Capacity strip + health chip
- [ ] Version edit (`startDate` / release)

---

## 7. Subtasks screens (complete if…)

- [ ] Add subtask on story/task/bug only
- [ ] Board: no top-level subtask cards by default; parent badge `n/m`
- [ ] Gantt nests subtasks
- [ ] Convert / promote with confirm

---

## 8. Known non-bugs

| Log / symptom | Cause | Action |
|---------------|-------|--------|
| `field-definitions` 404 (old builds) | Wrong path | Use `/fields` or restart gateway for alias |
| `INVALID_STATE_TRANSITION` | Workflow forbids that status jump | Use allowed transitions from board/workflow |
| Meilisearch upsert failed | Search optional locally | Ignore if Meili not running |
| Manager dashboard timeout | report-svc cold start | Retry after services ready |

---

## 9. Done = professional portal

Portal is **complete for Phases 0–2** when sections 5–7 checklists are green and hierarchy/fields/roadmap/gantt match this doc + 08/09/10.

Next backend/product phase: **Phase 3 — Time & workforce** (timesheets). Do not start AI (Phase 4) before that.

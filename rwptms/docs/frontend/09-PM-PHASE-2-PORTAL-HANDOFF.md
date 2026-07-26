# Project Management Phase 2 — Portal Frontend Handoff

**Audience:** Frontend engineers (`portal/rwptms-portal`)  
**Backend status:** Phase 2 planning/resources APIs live on gateway  
**Depends on:** Phase 0–1 portal complete — [08-PM-PHASE-0-1-PORTAL-HANDOFF.md](./08-PM-PHASE-0-1-PORTAL-HANDOFF.md)  
**Backlog:** [PHASE_2_IMPLEMENTATION_BACKLOG.md](../product/PHASE_2_IMPLEMENTATION_BACKLOG.md)

| | |
|--|--|
| **API plane** | Gateway `/v1/*` |
| **Envelope** | `{ success: true, data, meta?, request_id? }` |
| **Auth** | Workspace JWT |

**Out of scope:** Phase 3 timesheets, Phase 4 AI.

**Subtasks UX (parent-only create, board/Gantt nesting):** [10-PM-SUBTASKS-PORTAL-HANDOFF.md](./10-PM-SUBTASKS-PORTAL-HANDOFF.md)  
**Full Phases 0–2 portal Done checklist:** [11-PM-PORTAL-COMPLETENESS.md](./11-PM-PORTAL-COMPLETENESS.md)

---

## 1. What to build

| Priority | Screen | API |
|----------|--------|-----|
| P2 | Project roadmap timeline | `GET /v1/projects/:id/roadmap` |
| P2 | Milestones CRUD | `/v1/projects/:id/milestones` |
| P2 | Risk register | `/v1/projects/:id/risks` |
| P2 | Gantt chart | `GET /v1/tasks/schedule` (+ dependencies) |
| P2 | Critical path highlight | `GET /v1/tasks/critical-path?projectId=` |
| P2 | Capacity strip | `GET /v1/projects/:id/capacity` + existing workload |
| P2 | Health badge | `GET /v1/projects/:id/reports/health` |
| P2 | Version editor | `PATCH/DELETE …/versions/:versionId` |

---

## 2. Suggested routes

| Route | Purpose |
|-------|---------|
| `…/roadmap` | Epics + versions + milestones on a timeline |
| `…/gantt` or `…/schedule` | Issue bars + dependency lines + critical path toggle |
| `…/settings/risks` | Risk table |
| Overview header | Health grade chip + capacity utilization |

Reuse existing project hub shell; do not invent a new app.

---

## 3. TypeScript contracts

```typescript
type MilestoneStatus = 'planned' | 'at_risk' | 'achieved' | 'missed' | 'cancelled';

interface ProjectMilestone {
  id: string;
  organizationId: string;
  projectId: string;
  name: string;
  description: string | null;
  targetDate: string | null; // YYYY-MM-DD
  status: MilestoneStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
type RiskStatus = 'open' | 'mitigating' | 'closed';

interface ProjectRisk {
  id: string;
  organizationId: string;
  projectId: string;
  title: string;
  description: string | null;
  probability: RiskLevel;
  impact: RiskLevel;
  status: RiskStatus;
  ownerUserId: string | null;
  mitigation: string | null;
  relatedIssueId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ProjectVersion {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  startDate: string | null;
  releaseDate: string | null;
  status: string; // unreleased | released | …
  createdAt: string;
  updatedAt?: string;
}

interface RoadmapPayload {
  projectId: string;
  from: string | null;
  to: string | null;
  epics: Array<{
    id: string;
    key: string | null;
    title: string | null;
    status: string | null;
    statusCategory: 'todo' | 'in_progress' | 'done';
    /** Effective dates (explicit or rolled up from children) */
    startDate: string | null;
    dueDate: string | null;
    dateSource: 'explicit' | 'rolled_up' | 'none';
    explicitStartDate: string | null;
    explicitDueDate: string | null;
    rolledStartDate: string | null;
    rolledDueDate: string | null;
    childCount: number;
    doneCount: number;
    storyPointsSum: number;
    storyPointsDone: number;
    progressPct: number;
    kind: 'epic';
  }>;
  versions: Array<{
    id: string;
    name: string;
    description: string | null;
    startDate: string | null;
    releaseDate: string | null;
    status: string;
    kind: 'version';
  }>;
  milestones: Array<{
    id: string;
    name: string;
    description: string | null;
    targetDate: string | null;
    status: string;
    sortOrder: number;
    kind: 'milestone';
  }>;
  /** Epic↔epic initiative dependencies (issue links of type blocks) */
  dependencies: Array<{ fromId: string; toId: string; linkType: 'blocks' }>;
  meta: {
    epicCount: number;
    versionCount: number;
    milestoneCount: number;
    dependencyCount: number;
  };
}

interface GanttBar {
  id: string;
  key: string;
  title: string;
  projectId: string;
  issueType: string;
  status: string;
  statusCategory: 'todo' | 'in_progress' | 'done';
  priority: string;
  assigneeId: string | null;
  assignee: { id: string; displayName: string; email: string | null } | null;
  epicId: string | null;
  parentId: string | null;
  versionId: string | null;
  storyPoints: number | null;
  startDate: string | null;
  dueDate: string | null;
  dateSource: 'explicit' | 'rolled_up' | 'none';
  baselineStartDate: string | null;
  baselineDueDate: string | null;
  actualStartDate: string | null;
  actualEndDate: string | null;
  durationDays: number | null;
  progressPct: number;
  children?: GanttBar[];
}

interface SchedulePayload {
  /** Flat list for charts / search */
  data: GanttBar[];
  /** Prefer this for Gantt UI: epic → tasks → subtasks */
  tree: GanttBar[];
  dependencies: Array<{ fromId: string; toId: string; linkType: 'blocks' }>;
  milestones: Array<{
    id: string;
    name: string;
    targetDate: string | null;
    status: string;
    kind: 'milestone';
  }>;
  versions: Array<{
    id: string;
    name: string;
    startDate: string | null;
    releaseDate: string | null;
    status: string;
    kind: 'version';
  }>;
  meta: {
    projectId: string | null;
    from: string | null;
    to: string | null;
    issueCount: number;
    hierarchical: boolean;
    milestoneCount: number;
    versionCount: number;
  };
}

interface CriticalPathPayload {
  projectId: string;
  totalDurationDays: number;
  path: Array<{
    id: string;
    key: string;
    title: string;
    status: string;
    startDate: string | null;
    dueDate: string | null;
    durationDays: number;
    earliestFinishDays: number;
  }>;
  edges: Array<{ from: string; to: string }>;
}

interface CapacityPayload {
  projectId: string;
  sprint: {
    id: string;
    name: string;
    status: string;
    startDate: string | null;
    endDate: string | null;
    capacity: number | null;
  } | null;
  memberCount: number;
  capacityPoints: number | null;
  committedPoints: number;
  remainingCapacity: number | null;
  utilizationPct: number | null;
  sprintStats: {
    issueCount: number;
    completedIssueCount: number;
    totalStoryPoints: number;
    completedStoryPoints: number;
  } | null;
}

type HealthGrade = 'healthy' | 'watch' | 'at_risk' | 'critical';

interface ProjectHealthPayload {
  score: number; // 0–100
  grade: HealthGrade;
  factors: Array<{
    key: string;
    label: string;
    score: number;
    weight: number;
    detail: string;
  }>;
  summary: {
    totalIssues: number;
    doneIssues: number;
    overdueIssues: number;
    blockedIssues: number;
    openRisks: number;
    highRisks: number;
    missedMilestones: number;
    upcomingMilestones: number;
  };
}
```

---

## 4. API clients / query keys

```ts
// projects
['projects', id, 'roadmap', { from, to }]
['projects', id, 'milestones']
['projects', id, 'risks']
['projects', id, 'capacity', { sprintId }]
['projects', id, 'reports', 'health']
['projects', id, 'versions']

// tasks
['tasks', 'schedule', { projectId, from, to }]
['tasks', 'critical-path', { projectId }]
```

Invalidate roadmap after milestone/version mutations; invalidate health after risk/milestone/issue changes; invalidate schedule/critical-path after link or date changes.

---

## 5. Endpoint cheat sheet

| Method | Path | Notes |
|--------|------|-------|
| GET | `/v1/projects/:id/roadmap?from=&to=` | Epics + versions + milestones + **epic dependencies** + progress |
| GET/POST | `/v1/projects/:id/milestones` | Create body: `name`, optional `description`, `targetDate`, `status`, `sortOrder` |
| PATCH/DELETE | `/v1/projects/:id/milestones/:milestoneId` | |
| GET/POST | `/v1/projects/:id/risks` | Create: `title`, optional probability/impact/status/owner/mitigation/relatedIssueId |
| PATCH/DELETE | `/v1/projects/:id/risks/:riskId` | |
| GET | `/v1/projects/:id/capacity?sprintId=` | Defaults to active sprint |
| GET | `/v1/projects/:id/reports/health` | Cached ~1h in report-svc |
| GET | `/v1/projects/:id/reports/workload` | Existing (P1) |
| PATCH/DELETE | `/v1/projects/:id/versions/:versionId` | `startDate`, `releaseDate`, `status`, … |
| GET | `/v1/tasks/schedule?projectId=&from=&to=&includeUndated=` | **`tree` + `data` + deps + milestones + baselines** |
| POST | `/v1/tasks/baselines/capture` | `{ projectId, issueIds? }` — snapshot start/due → baseline |
| PATCH | `/v1/tasks/:id` | Optional `baselineStartDate` / `baselineDueDate` |
| GET | `/v1/tasks/critical-path?projectId=` | Required `projectId` |

Permissions: view for GET; mutate milestones/risks/versions via project `board:configure` (managers / project admins — same as labels).

---

## 6. UI specs (short)

### Gantt

- Prefer **`tree`** for nested rows (epic → tasks → subtasks); use `data` for flat overlays.
- Bars: `startDate`→`dueDate`; optional ghost bar for `baselineStartDate`→`baselineDueDate`.
- When `dateSource === 'rolled_up'`, show a subtle “from children” hint on epic rows.
- Color bars by `statusCategory` (`todo` / `in_progress` / `done`).
- Left column: show `assignee.displayName` (not raw UUID).
- Actual markers: `actualStartDate` / `actualEndDate` when present.
- Draw dependency arrows from `dependencies`; overlay `milestones` (◆) and `versions` (release lines).
- Toggle “Critical path” → fetch critical-path and highlight `path` ids.
- “Capture baseline” calls `POST /v1/tasks/baselines/capture` after planning freeze.

### Roadmap

- Draw **all** epics, including undated (`dateSource: 'none'` → stub / “set dates” chip).
- Prefer effective `startDate`/`dueDate` (may be `rolled_up` from children).
- Progress fill from `progressPct` (story-point weighted when points exist).
- Draw **versions** as release bars and **milestones** as diamonds.
- Epic dependency arrows from `dependencies`.

### Capacity

- Beside workload chart: `committedPoints / capacityPoints` and `utilizationPct`.
- Warn when utilization > 100%.

### Health

- Chip on overview: grade color + score.
- Drawer lists factors with detail strings.
- Link “Open risks” → risks settings.

### Risks

- Table: title, probability × impact badge, status, owner, mitigation.
- Create/edit modal; optional link to issue.

---

## 7. QA checklist

- [ ] Milestone CRUD survives refresh; org B cannot read org A milestones
- [ ] Roadmap filters by `from`/`to`; epic dependency arrows appear after linking two epics with `blocks`
- [ ] Gantt `tree` nests subtasks under parent under epic
- [ ] Gantt shows milestone diamonds from schedule payload
- [ ] Baseline ghost bar after `POST …/baselines/capture`
- [ ] Critical path updates when a mid-chain issue is completed (re-fetch)
- [ ] Capacity uses active sprint; override via `sprintId`
- [ ] Health grade moves when adding a high open risk
- [ ] Version `startDate` appears on roadmap
- [ ] `tsc --noEmit` clean

---

## 8. Roadmap vs Gantt (product contract)

| | Roadmap | Gantt |
|--|---------|-------|
| Audience | CEO → Director → PM → Lead | PM → Lead → contributors |
| Shows | Epics, releases, milestones, epic deps, progress | Tasks, subtasks, deps, critical path, baselines, milestones |
| Hides | Tasks, comments, worklogs | — |
| API | `GET …/roadmap` | `GET …/tasks/schedule` (+ critical-path) |

---

## 9. Do not

- Do not call NATS patterns from the browser.
- Do not start timesheet / AI UI in this phase.
- Do not invent a separate “planning microservice” client — all via gateway `/v1`.
- Do not render every backlog item on the **Roadmap** — use Gantt/backlog for that.
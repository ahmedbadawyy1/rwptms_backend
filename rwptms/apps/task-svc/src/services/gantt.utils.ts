import type { Issue } from '../entities/issue.entity';

export type GanttDependency = {
  fromId: string;
  toId: string;
  linkType: 'blocks';
};

export type DateSource = 'explicit' | 'rolled_up' | 'none';

export type StatusCategory = 'todo' | 'in_progress' | 'done';

export type GanttAssignee = {
  id: string;
  displayName: string;
  email: string | null;
};

export type GanttBar = {
  id: string;
  key: string;
  title: string;
  projectId: string;
  issueType: string;
  status: string;
  statusCategory: StatusCategory;
  priority: string;
  assigneeId: string | null;
  assignee: GanttAssignee | null;
  epicId: string | null;
  parentId: string | null;
  versionId: string | null;
  storyPoints: number | null;
  startDate: string | null;
  dueDate: string | null;
  dateSource: DateSource;
  baselineStartDate: string | null;
  baselineDueDate: string | null;
  /** ISO date from started_at when present */
  actualStartDate: string | null;
  /** ISO date from completed_at when present */
  actualEndDate: string | null;
  durationDays: number | null;
  progressPct: number;
  children?: GanttBar[];
};

const DONE = new Set(['done', 'closed', 'resolved', 'cancelled']);
const IN_PROGRESS = new Set([
  'in_progress',
  'in progress',
  'review',
  'in_review',
  'testing',
]);

export function toIsoDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  if (typeof d === 'string') return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

export function statusCategoryOf(status: string): StatusCategory {
  const s = String(status).toLowerCase();
  if (DONE.has(s)) return 'done';
  if (IN_PROGRESS.has(s)) return 'in_progress';
  return 'todo';
}

export function durationDaysForIssue(issue: Issue): number | null {
  if (issue.startDate && issue.dueDate) {
    const a = Date.parse(issue.startDate);
    const b = Date.parse(issue.dueDate);
    if (!Number.isNaN(a) && !Number.isNaN(b) && b >= a) {
      return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
    }
  }
  if (issue.originalEst != null && issue.originalEst > 0) {
    return Math.max(1, Math.ceil(issue.originalEst / 3600 / 8));
  }
  if (issue.storyPoints != null && issue.storyPoints > 0) {
    return Math.max(1, Math.ceil(issue.storyPoints));
  }
  return null;
}

/** Prefer time logged vs estimate, else status heuristics. */
export function leafProgressPct(issue: Issue): number {
  if (DONE.has(String(issue.status).toLowerCase())) return 100;
  if (issue.originalEst != null && issue.originalEst > 0) {
    const pct = Math.round(((issue.timeLogged ?? 0) / issue.originalEst) * 100);
    return Math.max(0, Math.min(99, pct));
  }
  if (issue.startedAt || statusCategoryOf(issue.status) === 'in_progress') return 50;
  return 0;
}

export function issueToGanttBar(
  issue: Issue,
  progressPct?: number,
  assigneeMap?: Record<string, { displayName: string; email: string | null }>,
): GanttBar {
  const assigneeId = issue.assigneeId;
  const resolved =
    assigneeId && assigneeMap?.[assigneeId]
      ? {
          id: assigneeId,
          displayName: assigneeMap[assigneeId].displayName,
          email: assigneeMap[assigneeId].email,
        }
      : assigneeId
        ? { id: assigneeId, displayName: assigneeId, email: null }
        : null;
  const hasExplicit = !!(issue.startDate || issue.dueDate);
  return {
    id: issue.id,
    key: issue.key,
    title: issue.title,
    projectId: issue.projectId,
    issueType: String(issue.issueType),
    status: String(issue.status),
    statusCategory: statusCategoryOf(issue.status),
    priority: String(issue.priority),
    assigneeId,
    assignee: resolved,
    epicId: issue.epicId,
    parentId: issue.parentId,
    versionId: issue.versionId ?? null,
    storyPoints: issue.storyPoints,
    startDate: issue.startDate,
    dueDate: issue.dueDate,
    dateSource: hasExplicit ? 'explicit' : 'none',
    baselineStartDate: issue.baselineStartDate ?? null,
    baselineDueDate: issue.baselineDueDate ?? null,
    actualStartDate: toIsoDate(issue.startedAt),
    actualEndDate: toIsoDate(issue.completedAt),
    durationDays: durationDaysForIssue(issue),
    progressPct: progressPct ?? leafProgressPct(issue),
  };
}

function weightedProgress(children: GanttBar[]): number {
  let weightSum = 0;
  let scored = 0;
  for (const c of children) {
    const w = Math.max(1, c.storyPoints ?? 1);
    weightSum += w;
    scored += c.progressPct * w;
  }
  if (weightSum === 0) return 0;
  return Math.round(scored / weightSum);
}

/**
 * Build epic → children → subtasks tree. Orphans (no epic) sit at root.
 * Subtasks nest under parent; if parent missing they attach to epic or root.
 */
export function buildGanttTree(
  issues: Issue[],
  assigneeMap?: Record<string, { displayName: string; email: string | null }>,
): GanttBar[] {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const bars = new Map<string, GanttBar>();
  for (const i of issues) {
    bars.set(i.id, issueToGanttBar(i, undefined, assigneeMap));
  }

  const childrenOf = new Map<string, string[]>();
  const ensure = (id: string) => {
    if (!childrenOf.has(id)) childrenOf.set(id, []);
  };

  for (const i of issues) {
    if (i.parentId && byId.has(i.parentId)) {
      ensure(i.parentId);
      childrenOf.get(i.parentId)!.push(i.id);
      continue;
    }
    if (
      i.epicId &&
      byId.has(i.epicId) &&
      String(i.issueType).toLowerCase() !== 'epic'
    ) {
      ensure(i.epicId);
      childrenOf.get(i.epicId)!.push(i.id);
    }
  }

  const attachChildren = (bar: GanttBar): GanttBar => {
    const kids = childrenOf.get(bar.id) ?? [];
    if (kids.length === 0) return bar;
    const children = kids
      .map((id) => bars.get(id))
      .filter((b): b is GanttBar => !!b)
      .map(attachChildren);

    const explicitStart = bar.startDate;
    const explicitDue = bar.dueDate;
    let startDate = explicitStart;
    let dueDate = explicitDue;
    for (const c of children) {
      if (c.startDate && (!startDate || c.startDate < startDate)) startDate = c.startDate;
      if (c.dueDate && (!dueDate || c.dueDate > dueDate)) dueDate = c.dueDate;
    }
    const rolled =
      (!explicitStart && !!startDate) || (!explicitDue && !!dueDate);
    const dateSource: DateSource =
      explicitStart || explicitDue
        ? rolled
          ? 'rolled_up'
          : 'explicit'
        : startDate || dueDate
          ? 'rolled_up'
          : 'none';

    return {
      ...bar,
      startDate,
      dueDate,
      dateSource,
      durationDays:
        startDate && dueDate
          ? Math.max(
              1,
              Math.round(
                (Date.parse(dueDate) - Date.parse(startDate)) / 86_400_000,
              ) + 1,
            )
          : bar.durationDays,
      progressPct: weightedProgress(children),
      children,
    };
  };

  const childIds = new Set<string>();
  for (const ids of childrenOf.values()) {
    for (const id of ids) childIds.add(id);
  }

  const roots: GanttBar[] = [];
  const ordered = [
    ...issues.filter((i) => String(i.issueType).toLowerCase() === 'epic'),
    ...issues.filter((i) => String(i.issueType).toLowerCase() !== 'epic'),
  ];
  const seen = new Set<string>();
  for (const i of ordered) {
    if (childIds.has(i.id) || seen.has(i.id)) continue;
    seen.add(i.id);
    roots.push(attachChildren(bars.get(i.id)!));
  }
  return roots;
}

export function normalizeBlockEdges(
  links: Array<{ sourceId: string; targetId: string; linkType: string }>,
  allowedIds?: Set<string>,
): GanttDependency[] {
  const out: GanttDependency[] = [];
  for (const l of links) {
    const type = String(l.linkType);
    let fromId: string;
    let toId: string;
    if (type === 'blocks') {
      fromId = l.sourceId;
      toId = l.targetId;
    } else if (type === 'is_blocked_by') {
      fromId = l.targetId;
      toId = l.sourceId;
    } else {
      continue;
    }
    if (allowedIds && (!allowedIds.has(fromId) || !allowedIds.has(toId))) {
      continue;
    }
    out.push({ fromId, toId, linkType: 'blocks' });
  }
  return out;
}

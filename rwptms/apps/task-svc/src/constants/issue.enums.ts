/** §15.3 — issue_type */
export type IssueType =
  | 'epic'
  | 'story'
  | 'task'
  | 'bug'
  | 'subtask';

/** §15.3 — priority_level */
export type IssuePriority =
  | 'Critical'
  | 'High'
  | 'Medium'
  | 'Low'
  | 'Trivial';

/** Kanban / workflow status (aligned with existing state machine). */
export type IssueWorkflowStatus =
  | 'todo'
  | 'in_progress'
  | 'review'
  | 'done'
  | 'cancelled'
  | 'backlog';

export const WORKLOG_SOURCES = ['manual', 'agent_suggested', 'timer'] as const;
export type WorklogSource = (typeof WORKLOG_SOURCES)[number];

/** JP-100 — Jira-style link types; `is_required_by` normalizes to `requires` with swapped ends. */
export const ISSUE_LINK_TYPES = [
  'blocks',
  'is_blocked_by',
  'relates_to',
  'duplicates',
  'clones',
  'requires',
  'is_required_by',
] as const;
export type IssueLinkType = (typeof ISSUE_LINK_TYPES)[number];

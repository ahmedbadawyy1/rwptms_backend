/** §10.1 — trigger_type values stored in DB */
export const AutomationTrigger = {
  ISSUE_CREATED: 'issue_created',
  ISSUE_UPDATED: 'issue_updated',
  STATUS_CHANGED: 'status_changed',
  PRIORITY_CHANGED: 'priority_changed',
  ASSIGNEE_CHANGED: 'assignee_changed',
  SPRINT_STARTED: 'sprint_started',
  SPRINT_COMPLETED: 'sprint_completed',
  DUE_DATE_APPROACHING: 'due_date_approaching',
  ISSUE_OVERDUE: 'issue_overdue',
  COMMENT_ADDED: 'comment_added',
  SCHEDULED: 'scheduled',
} as const;

export type AutomationTriggerId =
  (typeof AutomationTrigger)[keyof typeof AutomationTrigger];

/** §10.4 template_key values */
export const AutomationTemplateKey = {
  AUTO_ASSIGN_BUG_TO_LEAD: 'tpl_auto_assign_bug_to_lead',
  ESCALATE_OVERDUE_CRITICAL: 'tpl_escalate_overdue_critical',
  CLOSE_SUBTASKS_ON_STORY_DONE: 'tpl_close_subtasks_on_story_done',
  NOTIFY_ON_SPRINT_START: 'tpl_notify_on_sprint_start',
  UNESTIMATED_SPRINT_ALERT: 'tpl_unestimated_sprint_alert',
  REOPEN_BLOCKER_ON_DONE: 'tpl_reopen_blocker_on_done',
} as const;

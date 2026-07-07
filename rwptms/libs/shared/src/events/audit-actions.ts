/** Semantic customer audit actions (security.audit feature). */
/** Semantic audit action catalog (distinct from @AuditAction decorator). */
export const AuditActionCatalog = {
  TASK_CREATED: 'task.created',
  TASK_UPDATED: 'task.updated',
  TASK_DELETED: 'task.deleted',
  TASK_STATUS_CHANGED: 'task.status_changed',
  PROJECT_CREATED: 'project.created',
  PROJECT_UPDATED: 'project.updated',
  PROJECT_ARCHIVED: 'project.archived',
  USER_INVITED: 'user.invited',
  USER_ROLE_CHANGED: 'user.role_changed',
  USER_DEACTIVATED: 'user.deactivated',
  SCREENSHOT_VIEWED: 'screenshot.viewed',
  REPORT_EXPORTED: 'report.exported',
  POLICY_UPDATED: 'policy.updated',
  GDPR_EXPORT_REQUESTED: 'gdpr.export_requested',
  GDPR_DELETE_REQUESTED: 'gdpr.delete_requested',
  AUTH_LOGIN: 'auth.login',
  AUTH_LOGOUT: 'auth.logout',
  PASSWORD_RESET: 'auth.password_reset',
  BILLING_CHECKOUT: 'billing.checkout_started',
  API_REQUEST: 'http.request',
} as const;

export type AuditActionKey = (typeof AuditActionCatalog)[keyof typeof AuditActionCatalog];

export const AuditResourceType = {
  TASK: 'task',
  PROJECT: 'project',
  USER: 'user',
  SCREENSHOT: 'screenshot',
  REPORT: 'report',
  POLICY: 'policy',
  COMPLIANCE: 'compliance',
  AUTH: 'auth',
  BILLING: 'billing',
  API: 'api',
} as const;

/** Default retention for customer audit logs (days). */
export const DEFAULT_AUDIT_RETENTION_DAYS = 90;

/**
 * §11 — project-scoped capabilities checked via PROJECT.CHECK_CAPABILITY (JP-002).
 * Org JWT roles super_admin / org_admin bypass to full project-admin access.
 */
export type ProjectCapability =
  | 'issue:create'
  | 'issue:edit_own'
  | 'issue:edit_any'
  | 'issue:delete_own'
  | 'issue:delete_any'
  | 'issue:transition'
  | 'comment:add'
  | 'time:log'
  | 'sprint:manage'
  | 'workflow:configure'
  | 'board:configure'
  | 'reports:export'
  | 'automation:manage'
  | 'members:manage'
  | 'issue:reorder';

/** Optional issue context for own vs any checks */
export type ProjectCapabilityResource = {
  issueAssigneeId?: string | null;
  issueReporterId?: string | null;
  issueCreatedBy?: string | null;
};

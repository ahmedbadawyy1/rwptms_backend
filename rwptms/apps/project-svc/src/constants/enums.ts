/**
 * Project domain enums. Use these in the frontend for type-safe status/role values.
 */

/** Project lifecycle status (project.status column). Default is active. */
export enum ProjectStatus {
  Active = 'active',
  Archived = 'archived',
  Completed = 'completed',
}

/** Filter for list projects (maps to isArchived when active | archived). */
export type ProjectListStatusFilter = 'active' | 'archived';

/** Role of a user within a project. */
export enum ProjectMemberRole {
  Owner = 'owner',
  Contributor = 'contributor',
  Viewer = 'viewer',
}

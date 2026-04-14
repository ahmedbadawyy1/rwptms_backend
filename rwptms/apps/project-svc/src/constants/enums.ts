/**
 * Project domain enums (§15 spec + gateway compatibility).
 */

/** Project row status (§15.1). */
export enum ProjectStatus {
  Active = 'active',
  Archived = 'archived',
}

/** Filter for list projects. */
export type ProjectListStatusFilter = 'active' | 'archived';

/**
 * Roles within a project (§15.4 / task 01).
 * Legacy values `owner` / `contributor` are still accepted for older rows.
 */
export enum ProjectMemberRole {
  Admin = 'admin',
  Manager = 'manager',
  Developer = 'developer',
  Viewer = 'viewer',
  /** @deprecated use Admin */
  Owner = 'owner',
  /** @deprecated use Developer */
  Contributor = 'contributor',
}

export enum SprintStatus {
  Created = 'created',
  Active = 'active',
  Completed = 'completed',
  Cancelled = 'cancelled',
}

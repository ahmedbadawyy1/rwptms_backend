export enum UserRole {
  /**
   * @deprecated Use platform_operators table instead.
   * Kept in enum to avoid breaking existing tokens during migration.
   * No new customer users should have this role (enforced in user-svc).
   */
  SUPER_ADMIN = 'super_admin',
  ORG_ADMIN = 'org_admin',
  MANAGER = 'manager',
  EMPLOYEE = 'employee',
}

export enum UserStatus {
  ACTIVE = 'active',
  INACTIVE = 'inactive',
  INVITED = 'invited',
  SUSPENDED = 'suspended',
}

/** Customer-plane roles only. super_admin is excluded from the hierarchy
 * so it falls through as 0 and never gains elevated access. */
export const ROLE_HIERARCHY: Record<UserRole, number> = {
  [UserRole.SUPER_ADMIN]: 0, // deprecated — no elevated access on customer plane
  [UserRole.ORG_ADMIN]: 3,
  [UserRole.MANAGER]: 2,
  [UserRole.EMPLOYEE]: 1,
};

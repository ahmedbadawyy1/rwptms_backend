import type { UserRole, UserStatus } from '../constants/roles.enum';

export interface IJwtPayload {
  sub: string;
  org: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
}

export interface IUser {
  id: string;
  organizationId: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  firstName: string;
  lastName: string;
}

export interface IRequestUser {
  userId: string;
  orgId: string;
  role: UserRole;
}

/** Auth user shape returned by JWT strategy (same as IRequestUser) */
export interface IAuthUser {
  userId: string;
  orgId: string;
  role: UserRole;
  /** Access-token JTI when resolved from JWT (gateway session management). */
  jti?: string;
}

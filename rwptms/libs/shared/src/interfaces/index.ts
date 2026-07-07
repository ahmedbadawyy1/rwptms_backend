import type { UserRole, UserStatus } from '../constants/roles.enum';
import { PlatformOperatorRole } from '../constants/platform-roles.enum';

export interface IJwtPayload {
  sub: string;
  org: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
  /** Present on OAuth2-issued workspace tokens. */
  scopes?: string[];
  authType?: 'jwt' | 'oauth';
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
  authType?: 'jwt' | 'api_key' | 'oauth';
  scopes?: string[];
  apiKeyId?: string;
}

/** Auth user shape returned by JWT strategy (same as IRequestUser) */
export interface IAuthUser {
  userId: string;
  orgId: string;
  role: UserRole;
  /** Access-token JTI when resolved from JWT (gateway session management). */
  jti?: string;
  authType?: 'jwt' | 'api_key' | 'oauth';
  scopes?: string[];
}

// ---------------------------------------------------------------------------
// Platform plane — Taskio staff identity (distinct from customer users)
// ---------------------------------------------------------------------------

export { PlatformOperatorRole };

export interface IPlatformJwtPayload {
  sub: string;
  /** Always 'platform' — used to reject these tokens on customer routes. */
  aud: 'platform';
  role: PlatformOperatorRole;
  jti: string;
  iat: number;
  exp: number;
}

/** Request user shape attached by PlatformAuthGuard. */
export interface IPlatformRequestUser {
  operatorId: string;
  role: PlatformOperatorRole;
  jti: string;
}

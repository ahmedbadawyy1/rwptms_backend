import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { IRequestUser, IPlatformRequestUser } from '../interfaces';
import type { UserRole } from '../constants';
import type { PlatformOperatorRole } from '../constants/platform-roles.enum';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): IRequestUser | undefined => {
    const request = ctx.switchToHttp().getRequest();
    return request.user as IRequestUser | undefined;
  },
);

export const OrgId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user as IRequestUser | undefined;
    return user?.orgId;
  },
);

export const ROLES_KEY = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const IS_AGENT_REQUEST_KEY = 'isAgentRequest';
export const IsAgentRequest = () => SetMetadata(IS_AGENT_REQUEST_KEY, true);

export const PLATFORM_ROLES_KEY = 'platform_roles';
export const PlatformRoles = (...roles: PlatformOperatorRole[]) =>
  SetMetadata(PLATFORM_ROLES_KEY, roles);

export const CurrentPlatformUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): IPlatformRequestUser | undefined => {
    const request = ctx.switchToHttp().getRequest();
    return request.user as IPlatformRequestUser | undefined;
  },
);

export { AuditAction, AUDIT_ACTION_KEY } from './audit-action.decorator';
export type { AuditActionMetadata } from './audit-action.decorator';
export {
  RequiresScope,
  SCOPES_KEY,
  AllowsApiKey,
  ALLOWS_API_KEY_SCOPES_KEY,
} from './requires-scope.decorator';

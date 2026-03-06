import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { IRequestUser } from '../interfaces';
import type { UserRole } from '../constants';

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


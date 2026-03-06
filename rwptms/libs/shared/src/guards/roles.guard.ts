import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLE_HIERARCHY, UserRole } from '../constants';
import type { IRequestUser } from '../interfaces';
import { ROLES_KEY } from '../decorators';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles =
      this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user as IRequestUser | undefined;

    if (!user) {
      throw new ForbiddenException('Missing authenticated user');
    }

    const userLevel = ROLE_HIERARCHY[user.role];
    const minRequired = Math.min(
      ...requiredRoles.map((role) => ROLE_HIERARCHY[role]),
    );

    if (userLevel >= minRequired) {
      return true;
    }

    throw new ForbiddenException('Insufficient role for this resource');
  }
}


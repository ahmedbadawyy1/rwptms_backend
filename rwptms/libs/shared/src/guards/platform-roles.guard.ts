import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformOperatorRole } from '../constants/platform-roles.enum';
import type { IPlatformRequestUser } from '../interfaces';
import { PLATFORM_ROLES_KEY } from '../decorators';

@Injectable()
export class PlatformRolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<PlatformOperatorRole[]>(
      PLATFORM_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user as IPlatformRequestUser | undefined;

    if (!user) {
      throw new ForbiddenException('Missing authenticated platform user');
    }

    if (!requiredRoles.includes(user.role)) {
      throw new ForbiddenException('Insufficient platform role');
    }

    return true;
  }
}

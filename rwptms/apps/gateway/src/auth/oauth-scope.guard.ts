import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOWS_API_KEY_SCOPES_KEY } from '@rwptms/shared';
import type { IRequestUser } from '@rwptms/shared';

/**
 * Enforces integration scopes on OAuth2-issued workspace tokens.
 * API keys are validated in ApiKeyAuthGuard; interactive JWTs skip scope checks.
 */
@Injectable()
export class OAuthScopeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<string[]>(
      ALLOWS_API_KEY_SCOPES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required?.length) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user as IRequestUser | undefined;
    if (user?.authType !== 'oauth') return true;

    const scopes = user.scopes ?? [];
    const ok = required.every((s) => scopes.includes(s));
    if (!ok) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_SCOPE',
        message: 'OAuth token does not include required scope',
      });
    }
    return true;
  }
}

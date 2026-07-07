import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ALLOWS_API_KEY_SCOPES_KEY } from '@rwptms/shared';

const API_KEY_PREFIX = 'tk_live_';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const header = (req.headers.authorization as string | undefined) ?? '';
    const apiHeader = (req.headers['x-api-key'] as string | undefined) ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const token = bearer || apiHeader.trim();
    if (token.startsWith(API_KEY_PREFIX)) {
      const allows = this.reflector.getAllAndOverride<string[]>(
        ALLOWS_API_KEY_SCOPES_KEY,
        [context.getHandler(), context.getClass()],
      );
      if (allows?.length) {
        return true;
      }
      throw new UnauthorizedException('API key auth not supported on this route');
    }
    return super.canActivate(context);
  }

  handleRequest<TUser>(
    err: Error | null,
    user: TUser,
    info: Error | null,
  ): TUser {
    if (info?.name === 'TokenExpiredError') {
      throw new UnauthorizedException('TOKEN_EXPIRED');
    }
    if (err || !user) {
      throw err ?? new UnauthorizedException('UNAUTHORIZED');
    }
    return user;
  }
}

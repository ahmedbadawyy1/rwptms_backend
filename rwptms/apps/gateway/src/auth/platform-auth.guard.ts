import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class PlatformAuthGuard extends AuthGuard('platform-jwt') {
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

  canActivate(context: ExecutionContext) {
    return super.canActivate(context);
  }
}

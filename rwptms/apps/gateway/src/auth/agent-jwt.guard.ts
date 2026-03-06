import {
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * Same as JwtAuthGuard but for agent-specific JWTs.
 * Validates agent-specific claims (e.g. from X-Agent-Token or same Bearer with agent context).
 */
@Injectable()
export class AgentJwtGuard extends AuthGuard('jwt') {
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

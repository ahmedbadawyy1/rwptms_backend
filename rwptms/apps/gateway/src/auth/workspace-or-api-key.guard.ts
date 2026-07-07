import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiKeyAuthGuard } from './api-key-auth.guard';
import { JwtAuthGuard } from './jwt-auth.guard';

const API_KEY_PREFIX = 'tk_live_';

@Injectable()
export class WorkspaceOrApiKeyGuard implements CanActivate {
  constructor(
    private readonly jwtGuard: JwtAuthGuard,
    private readonly apiKeyGuard: ApiKeyAuthGuard,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = (req.headers.authorization as string | undefined) ?? '';
    const apiHeader = (req.headers['x-api-key'] as string | undefined) ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const token = bearer || apiHeader.trim();
    if (token.startsWith(API_KEY_PREFIX)) {
      return this.apiKeyGuard.canActivate(context);
    }
    const ok = await this.jwtGuard.canActivate(context);
    if (ok) {
      const user = req.user as { authType?: string };
      if (user && !user.authType) user.authType = 'jwt';
    }
    return ok as boolean;
  }
}

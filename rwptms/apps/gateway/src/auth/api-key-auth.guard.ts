import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import Redis from 'ioredis';
import {
  ALLOWS_API_KEY_SCOPES_KEY,
  getRequiredConfig,
  NATS_PATTERNS,
} from '@rwptms/shared';

const API_KEY_PREFIX = 'tk_live_';
const API_KEY_RATE_WINDOW_SEC = 60;
const API_KEY_RATE_LIMIT = 300;

@Injectable()
export class ApiKeyAuthGuard implements CanActivate {
  private redis: Redis | null = null;

  constructor(
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    private readonly reflector: Reflector,
    private readonly config: ConfigService,
  ) {}

  private getRedis(): Redis {
    if (!this.redis) {
      const url = getRequiredConfig(this.config, 'REDIS_URL', {
        productionOnly: true,
        fallback: 'redis://localhost:6379',
      });
      this.redis = new Redis(url);
    }
    return this.redis;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowedScopes = this.reflector.getAllAndOverride<string[]>(
      ALLOWS_API_KEY_SCOPES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!allowedScopes?.length) {
      throw new UnauthorizedException('API key auth not supported on this route');
    }

    const req = context.switchToHttp().getRequest();
    const header = (req.headers.authorization as string | undefined) ?? '';
    const apiHeader = (req.headers['x-api-key'] as string | undefined) ?? '';
    const token = header.startsWith('Bearer ')
      ? header.slice(7).trim()
      : apiHeader.trim();
    if (!token.startsWith(API_KEY_PREFIX)) {
      throw new UnauthorizedException('API key required');
    }

    const result = await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.ENTERPRISE.API_KEY_VALIDATE, { token }),
    );

    await this.enforceRateLimit(result.keyId as string);

    const scopes: string[] = result.scopes ?? [];
    const ok = allowedScopes.every((s) => scopes.includes(s));
    if (!ok) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_SCOPE',
        message: 'API key does not include required scope',
      });
    }

    req.user = {
      userId: '00000000-0000-0000-0000-000000000000',
      orgId: result.orgId,
      role: 'org_admin',
      authType: 'api_key',
      scopes,
      apiKeyId: result.keyId,
    };
    return true;
  }

  private async enforceRateLimit(keyId: string): Promise<void> {
    const windowKey = Math.floor(Date.now() / (API_KEY_RATE_WINDOW_SEC * 1000));
    const key = `rl:apikey:${keyId}:${windowKey}`;
    try {
      const count = await this.getRedis().incr(key);
      if (count === 1) {
        await this.getRedis().expire(key, API_KEY_RATE_WINDOW_SEC);
      }
      if (count > API_KEY_RATE_LIMIT) {
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'RATE_LIMIT_EXCEEDED',
              message: `API key rate limit exceeded (${API_KEY_RATE_LIMIT} req/min)`,
            },
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
    }
  }
}

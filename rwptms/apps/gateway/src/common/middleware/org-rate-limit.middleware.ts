import { Injectable, NestMiddleware, HttpException, HttpStatus } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import Redis from 'ioredis';
import { ConfigService } from '@nestjs/config';
import { getRequiredConfig } from '@rwptms/shared';
import {
  extractWorkspaceJwtClaims,
  loadJwtPublicKey,
} from '../utils/workspace-jwt.util';

const WINDOW_SEC = 60;

const PLAN_LIMITS: Record<string, number> = {
  free: 300,
  team: 1000,
  business: 3000,
  enterprise: 10000,
};

@Injectable()
export class OrgRateLimitMiddleware implements NestMiddleware {
  private redis: Redis | null = null;
  private publicKeyPem: string | null = null;

  constructor(private readonly config: ConfigService) {}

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

  private getPublicKey(): string {
    if (this.publicKeyPem === null) {
      this.publicKeyPem = loadJwtPublicKey(this.config.get<string>('JWT_PUBLIC_KEY'));
    }
    return this.publicKeyPem;
  }

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const path = req.path ?? '';
    if (
      path.includes('/auth/login') ||
      path.includes('/webhooks/') ||
      path === '/health' ||
      path.startsWith('/api/docs')
    ) {
      return next();
    }

    const authHeader = req.headers.authorization;
    const claims = extractWorkspaceJwtClaims(authHeader, this.getPublicKey());
    if (!claims?.orgId) {
      return next();
    }

    const { orgId, orgPlan } = claims;
    const limit = PLAN_LIMITS[orgPlan] ?? PLAN_LIMITS.free;
    const windowKey = Math.floor(Date.now() / (WINDOW_SEC * 1000));
    const key = `rl:org:${orgId}:${windowKey}`;

    try {
      const count = await this.getRedis().incr(key);
      if (count === 1) {
        await this.getRedis().expire(key, WINDOW_SEC);
      }
      if (count > limit) {
        res.setHeader('Retry-After', String(WINDOW_SEC));
        throw new HttpException(
          {
            success: false,
            error: {
              code: 'RATE_LIMIT_EXCEEDED',
              message: `Organization rate limit exceeded (${limit} req/min)`,
            },
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    } catch (err) {
      if (err instanceof HttpException) throw err;
    }
    next();
  }
}

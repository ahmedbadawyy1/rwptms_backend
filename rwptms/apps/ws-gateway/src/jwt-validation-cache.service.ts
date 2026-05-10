import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import * as crypto from 'crypto';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, UserRole } from '@rwptms/shared';

const DEFAULT_TTL_SEC = parseInt(
  process.env.WS_JWT_CACHE_TTL_SEC ?? '60',
  10,
);

export interface ValidatedJwtClaims {
  userId: string;
  orgId: string;
  role: UserRole;
  orgPlan?: string | null;
}

interface CacheHitResult extends ValidatedJwtClaims {
  cached: true;
}

interface CacheMissResult extends ValidatedJwtClaims {
  cached: false;
}

export type ValidateResult = CacheHitResult | CacheMissResult;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function cacheKey(tokenHash: string): string {
  return `ws:jwt:${tokenHash}`;
}

/**
 * Caches `auth.validate_token` results in Redis to avoid a NATS round-trip on every
 * Socket.IO handshake. TTL is short (default 60s) so revoked tokens stop working
 * within a minute even though the gateway never sees the revocation directly.
 */
@Injectable()
export class JwtValidationCacheService {
  private readonly logger = new Logger(JwtValidationCacheService.name);
  private readonly ttlSec: number;

  constructor(
    @Inject('REDIS') private readonly redis: Redis,
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
  ) {
    this.ttlSec = Number.isFinite(DEFAULT_TTL_SEC) && DEFAULT_TTL_SEC > 0
      ? DEFAULT_TTL_SEC
      : 60;
  }

  async validate(accessToken: string): Promise<ValidateResult> {
    const tokenHash = hashToken(accessToken);
    const key = cacheKey(tokenHash);

    try {
      const raw = await this.redis.get(key);
      if (raw) {
        const parsed = JSON.parse(raw) as ValidatedJwtClaims;
        return { ...parsed, cached: true };
      }
    } catch (err) {
      this.logger.warn(
        `JWT cache lookup failed (${(err as Error).message}); falling back to NATS`,
      );
    }

    const claims = (await firstValueFrom(
      this.authClient.send(NATS_PATTERNS.AUTH.VALIDATE_TOKEN, {
        accessToken,
      }),
    )) as ValidatedJwtClaims;

    if (this.ttlSec > 0) {
      try {
        await this.redis.set(
          key,
          JSON.stringify({
            userId: claims.userId,
            orgId: claims.orgId,
            role: claims.role,
            orgPlan: claims.orgPlan ?? null,
          }),
          'EX',
          this.ttlSec,
        );
      } catch (err) {
        this.logger.warn(
          `JWT cache write failed (${(err as Error).message}); continuing without caching`,
        );
      }
    }

    return { ...claims, cached: false };
  }

  /** Best-effort invalidation (called on disconnect / logout if token is known). */
  async invalidate(accessToken: string): Promise<void> {
    try {
      await this.redis.del(cacheKey(hashToken(accessToken)));
    } catch {
      // best-effort
    }
  }
}

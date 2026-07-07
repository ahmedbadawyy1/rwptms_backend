import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { IRequestUser } from '../interfaces';
import { NATS_PATTERNS } from '../events/nats-patterns';
import {
  FEATURE_KEY_METADATA,
  SEAT_REQUIRED_METADATA,
} from './entitlement.decorator';
import { FeatureKey } from './feature-keys.enum';

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 min

interface CachedEntitlements {
  features: string[];
  status: string;
  expiresAt: number;
}

/** In-memory fallback cache used when Redis is not wired in the guard directly. */
const localCache = new Map<string, CachedEntitlements>();
const orgActiveCache = new Map<string, { active: boolean; expiresAt: number }>();

@Injectable()
export class EntitlementGuard implements CanActivate {
  private readonly logger = new Logger(EntitlementGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject('BILLING_SERVICE') private readonly billingClient?: ClientProxy,
    @Optional() @Inject('USER_SERVICE') private readonly userClient?: ClientProxy,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredFeatures = this.reflector.getAllAndOverride<FeatureKey[]>(
      FEATURE_KEY_METADATA,
      [context.getHandler(), context.getClass()],
    );

    const requiresSeat = this.reflector.getAllAndOverride<boolean>(
      SEAT_REQUIRED_METADATA,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredFeatures?.length && !requiresSeat) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user as IRequestUser | undefined;
    if (!user?.orgId) {
      throw new ForbiddenException({
        code: 'MISSING_ORG_CONTEXT',
        message:
          'Missing organization context in authenticated session. Re-login or select a workspace.',
      });
    }

    if (user.authType === 'api_key') {
      const entitlements = await this.getEntitlements(user.orgId);
      if (entitlements.status === 'canceled' || entitlements.status === 'unpaid') {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_INACTIVE',
          message: 'Subscription is inactive. Please update your billing.',
          upgradeUrl: this.upgradeUrl(),
        });
      }
      if (!entitlements.features.includes(FeatureKey.INTEGRATIONS_API)) {
        throw new ForbiddenException({
          code: 'FEATURE_NOT_AVAILABLE',
          feature: FeatureKey.INTEGRATIONS_API,
          message: `Your current plan does not include "${FeatureKey.INTEGRATIONS_API}".`,
          upgradeUrl: this.upgradeUrl(),
        });
      }
      return true;
    }

    const orgActive = await this.isOrgActive(user.orgId);
    if (!orgActive) {
      throw new ForbiddenException({
        code: 'TENANT_SUSPENDED',
        message: 'This workspace has been deactivated. Contact Taskio support.',
      });
    }

    if (requiredFeatures?.length) {
      const entitlements = await this.getEntitlements(user.orgId);
      if (entitlements.status === 'canceled' || entitlements.status === 'unpaid') {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_INACTIVE',
          message: 'Subscription is inactive. Please update your billing.',
          upgradeUrl: this.upgradeUrl(),
        });
      }
      if (entitlements.status === 'past_due' && this.isWriteMethod(context)) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_READ_ONLY',
          message: 'Your subscription is past due. Update payment to restore write access.',
          upgradeUrl: this.upgradeUrl(),
        });
      }
      for (const key of requiredFeatures) {
        if (!entitlements.features.includes(key)) {
          throw new ForbiddenException({
            code: 'FEATURE_NOT_AVAILABLE',
            feature: key,
            message: `Your current plan does not include "${key}".`,
            upgradeUrl: this.upgradeUrl(),
          });
        }
      }
    }

    if (requiresSeat) {
      const avail = await this.checkSeat(user.orgId);
      if (!avail) {
        throw new ForbiddenException({
          code: 'SEAT_LIMIT_REACHED',
          message: 'You have reached your seat limit. Upgrade your plan or purchase more seats.',
          upgradeUrl: this.upgradeUrl(),
        });
      }
    }

    return true;
  }

  private async isOrgActive(orgId: string): Promise<boolean> {
    const cached = orgActiveCache.get(orgId);
    if (cached && cached.expiresAt > Date.now()) return cached.active;
    if (!this.userClient) return true;
    try {
      const result = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.CHECK_ORG_ACTIVE, { orgId }),
      );
      const active = result?.active !== false;
      orgActiveCache.set(orgId, { active, expiresAt: Date.now() + CACHE_TTL_MS });
      return active;
    } catch {
      return true;
    }
  }

  private async getEntitlements(orgId: string): Promise<CachedEntitlements> {
    const cached = localCache.get(orgId);
    if (cached && cached.expiresAt > Date.now()) return cached;

    if (!this.billingClient) {
      return { features: [], status: 'active', expiresAt: Date.now() + CACHE_TTL_MS };
    }

    try {
      const result = await firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.GET_ENTITLEMENTS, { orgId }),
      );
      const entry: CachedEntitlements = {
        features: (result.features ?? []).filter((f: { enabled: boolean }) => f.enabled).map((f: { key: string }) => f.key),
        status: result.status ?? 'active',
        expiresAt: Date.now() + CACHE_TTL_MS,
      };
      localCache.set(orgId, entry);
      return entry;
    } catch (err) {
      this.logger.warn(`Failed to fetch entitlements for org ${orgId}: ${(err as Error).message}`);
      return { features: [], status: 'active', expiresAt: Date.now() + 30_000 };
    }
  }

  private async checkSeat(orgId: string): Promise<boolean> {
    if (!this.billingClient) return true;
    try {
      const result = await firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.GET_SEAT_AVAILABILITY, { orgId }),
      );
      return result?.available !== false;
    } catch {
      return true;
    }
  }

  private upgradeUrl(): string {
    return `${process.env.PUBLIC_APP_URL ?? 'https://portal.taskio.digital'}/billing/upgrade`;
  }

  private isWriteMethod(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const method = (req.method ?? 'GET').toUpperCase();
    return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  }

  static invalidateCache(orgId: string) {
    localCache.delete(orgId);
    orgActiveCache.delete(orgId);
  }
}

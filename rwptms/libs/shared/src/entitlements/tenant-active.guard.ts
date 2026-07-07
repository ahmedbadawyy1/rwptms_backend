import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { IRequestUser } from '../interfaces';
import { NATS_PATTERNS } from '../events/nats-patterns';

const CACHE_TTL_MS = 5 * 60 * 1000;
const orgActiveCache = new Map<string, { active: boolean; expiresAt: number }>();

@Injectable()
export class TenantActiveGuard implements CanActivate {
  private readonly logger = new Logger(TenantActiveGuard.name);

  constructor(
    @Optional() @Inject('USER_SERVICE') private readonly userClient?: ClientProxy,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user as IRequestUser | undefined;
    if (!user?.orgId) return true;

    const active = await this.isOrgActive(user.orgId);
    if (!active) {
      throw new ForbiddenException({
        code: 'TENANT_SUSPENDED',
        message: 'This workspace has been deactivated. Contact Taskio support.',
      });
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
    } catch (err) {
      this.logger.warn(`Org active check failed for ${orgId}: ${(err as Error).message}`);
      return true;
    }
  }

  static invalidateCache(orgId: string) {
    orgActiveCache.delete(orgId);
  }
}

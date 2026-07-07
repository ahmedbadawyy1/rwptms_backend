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
import { QUOTA_METRIC_METADATA } from './quota.decorator';

@Injectable()
export class QuotaGuard implements CanActivate {
  private readonly logger = new Logger(QuotaGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject('BILLING_SERVICE') private readonly billingClient?: ClientProxy,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const metric = this.reflector.getAllAndOverride<string>(QUOTA_METRIC_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!metric) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user as IRequestUser | undefined;
    if (!user?.orgId) {
      throw new ForbiddenException({
        code: 'MISSING_ORG_CONTEXT',
        message: 'Missing organization context',
      });
    }

    if (!this.billingClient) return true;

    try {
      const result = await firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.CHECK_QUOTA, {
          orgId: user.orgId,
          metric,
          delta: 1,
        }),
      );
      if (result?.allowed === false) {
        throw new ForbiddenException({
          code: result.code ?? 'QUOTA_EXCEEDED',
          metric,
          used: result.used,
          limit: result.limit,
          message: `Quota exceeded for ${metric}`,
          upgradeUrl: `${process.env.PUBLIC_APP_URL ?? 'https://portal.taskio.digital'}/billing/upgrade`,
        });
      }
      return true;
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      this.logger.warn(`Quota check failed for ${user.orgId}/${metric}: ${(err as Error).message}`);
      return true;
    }
  }
}

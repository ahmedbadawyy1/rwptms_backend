import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Inject } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { Observable, tap } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import type { IPlatformRequestUser } from '@rwptms/shared';

export const AUDIT_PLATFORM_ACTION_KEY = 'audit_platform_action';

/** Decorator to tag a platform endpoint for automatic audit logging. */
export const AuditPlatformAction = (action: string) =>
  SetMetadata(AUDIT_PLATFORM_ACTION_KEY, action);

@Injectable()
export class PlatformAuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    @Inject('PLATFORM_SERVICE') private readonly platformClient: ClientProxy,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const action = this.reflector.getAllAndOverride<string>(
      AUDIT_PLATFORM_ACTION_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!action) return next.handle();

    const request = context.switchToHttp().getRequest<{
      user?: IPlatformRequestUser;
      body?: Record<string, unknown>;
      params?: Record<string, string>;
      ip?: string;
      headers?: Record<string, string | string[]>;
      operatorEmail?: string;
    }>();

    const operator = request.user;
    if (!operator) return next.handle();

    const ipAddress = request.ip ?? null;
    const userAgent = (request.headers?.['user-agent'] as string) ?? null;
    const targetOrgId =
      (request.params?.['orgId'] ?? request.body?.['orgId'] ?? null) as string | null;

    return next.handle().pipe(
      tap(() => {
        // Fire-and-forget — never block the response
        this.platformClient
          .emit(NATS_PATTERNS.PLATFORM.AUDIT_LOG, {
            operatorId: operator.operatorId,
            operatorEmail: (request as { operatorEmail?: string }).operatorEmail ?? '',
            action,
            targetOrgId,
            resourceType: request.params?.['orgId'] ? 'org' : null,
            resourceId: request.params?.['orgId'] ?? null,
            newValues: request.body ?? null,
            ipAddress,
            userAgent,
          })
          .subscribe({ error: () => undefined });
      }),
    );
  }
}

import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Optional,
  Inject,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ClientProxy } from '@nestjs/microservices';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AUDIT_ACTION_KEY, type AuditActionMetadata } from '../decorators/audit-action.decorator';
import { AuditActionCatalog } from '../events/audit-actions';

export const ADMIN_SERVICE = 'ADMIN_SERVICE';
const AUDIT_PATTERN = 'audit.log';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    @Optional()
    @Inject(ADMIN_SERVICE)
    private readonly adminClient: ClientProxy | null,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      method?: string;
      path?: string;
      user?: { userId?: string; orgId?: string };
      requestId?: string;
      ip?: string;
    }>();
    const method = request.method ?? '';
    const semantic = this.reflector.getAllAndOverride<AuditActionMetadata>(
      AUDIT_ACTION_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!semantic && !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return next.handle();
    }

    return next.handle().pipe(
      tap({
        next: () => {
          this.emitAudit(request, context, semantic, null);
        },
        error: (err) => {
          this.emitAudit(request, context, semantic, err);
        },
      }),
    );
  }

  private emitAudit(
    request: {
      method?: string;
      path?: string;
      user?: { userId?: string; orgId?: string };
      requestId?: string;
      ip?: string;
      headers?: Record<string, string | string[] | undefined>;
    },
    context: ExecutionContext,
    semantic: AuditActionMetadata | undefined,
    err: unknown,
  ): void {
    if (!this.adminClient) return;
    const response = context
      .switchToHttp()
      .getResponse<{ statusCode?: number }>();
    const statusCode = response?.statusCode ?? (err ? 500 : 200);
    const payload = {
      userId: request.user?.userId ?? null,
      orgId: request.user?.orgId ?? null,
      method: request.method,
      path: request.path,
      statusCode,
      ip:
        request.ip ?? (request.headers?.['x-forwarded-for'] as string) ?? null,
      requestId: request.requestId ?? null,
      timestamp: new Date().toISOString(),
      ...(semantic
        ? {
            action: semantic.action,
            resourceType: semantic.resourceType,
            newValues: {
              method: request.method,
              path: request.path,
              statusCode,
            },
          }
        : {
            action: AuditActionCatalog.API_REQUEST,
            resourceType: 'api',
            newValues: {
              method: request.method,
              path: request.path,
              statusCode,
              requestId: request.requestId,
            },
          }),
    };
    try {
      this.adminClient.emit(AUDIT_PATTERN, payload).subscribe({
        error: (e) => {
          console.error('[AuditInterceptor] emit failed', e);
        },
      });
    } catch {
      // Ignore
    }
  }
}

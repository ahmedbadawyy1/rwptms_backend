import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Optional,
  Inject,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';

export const ADMIN_SERVICE = 'ADMIN_SERVICE';
const AUDIT_PATTERN = 'audit.log';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    @Optional()
    @Inject(ADMIN_SERVICE)
    private readonly adminClient: ClientProxy | null,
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

    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      return next.handle();
    }

    return next.handle().pipe(
      tap({
        next: () => {
          this.emitAudit(request, context, null);
        },
        error: (err) => {
          this.emitAudit(request, context, err);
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
    err: unknown,
  ): void {
    if (!this.adminClient) return;
    const response = context
      .switchToHttp()
      .getResponse<{ statusCode?: number }>();
    const statusCode = response?.statusCode ?? 500;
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
    };
    try {
      this.adminClient.emit(AUDIT_PATTERN, payload).subscribe({
        error: (e) => {
          // Fire-and-forget: do not block or throw
          console.error('[AuditInterceptor] emit failed', e);
        },
      });
    } catch {
      // Ignore
    }
  }
}

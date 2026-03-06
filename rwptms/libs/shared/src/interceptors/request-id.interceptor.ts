import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class RequestIdInterceptor implements NestInterceptor {
  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string>;
      requestId?: string;
    }>();
    const existing = request.headers['x-request-id'];
    const requestId = existing ?? uuidv4();
    request.requestId = requestId;
    request.headers['x-request-id'] = requestId;

    return next.handle().pipe(
      tap(() => {
        const response = context.switchToHttp().getResponse<{
          setHeader?: (name: string, value: string) => void;
        }>();
        if (response?.setHeader) {
          response.setHeader('X-Request-ID', requestId);
        }
      }),
    );
  }
}

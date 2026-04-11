import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class RequestIdInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string>;
      requestId?: string;
    }>();
    const response = context.switchToHttp().getResponse<Response>();
    const existing = request.headers['x-request-id'];
    const requestId = existing ?? uuidv4();
    request.requestId = requestId;
    request.headers['x-request-id'] = requestId;

    // Set before the handler so streaming routes (e.g. avatar pipe) do not
    // throw ERR_HTTP_HEADERS_SENT when the interceptor's teardown runs late.
    if (!response.headersSent) {
      response.setHeader('X-Request-ID', requestId);
    }

    return next.handle();
  }
}

import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { Request } from 'express';

/**
 * Marks multipart/form-data requests so that ValidationPipe does not reject
 * the "file" (or other file) field with "Unexpected field".
 * Must run before the global ValidationPipe.
 */
@Injectable()
export class MultipartSkipValidationInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const contentType = req.headers['content-type'] ?? '';
    if (
      typeof contentType === 'string' &&
      contentType.includes('multipart/form-data')
    ) {
      (
        req as Request & { _skipStrictBodyValidation?: boolean }
      )._skipStrictBodyValidation = true;
    }
    return next.handle();
  }
}

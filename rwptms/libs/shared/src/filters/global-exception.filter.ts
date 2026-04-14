import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { Response } from 'express';
import { HTTP_STATUS_MAP } from '../constants/error-codes.constants';
import { extractStructuredRpcError } from '../utils/rpc-client-error';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    // Only handle HTTP requests here; let other contexts (RPC, WS) use their own handlers
    if (host.getType() !== 'http') {
      throw exception;
    }

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<{
      headers?: { 'x-request-id'?: string };
      requestId?: string;
      originalUrl?: string;
      method?: string;
    }>();
    const requestId =
      request?.requestId ??
      (request?.headers && request.headers['x-request-id']) ??
      undefined;

    // If the response was already sent by a route handler or another filter, don't try to write again
    if (response.headersSent) {
      const msg = (exception as Error)?.message ?? 'Unknown error';
      const stack = (exception as Error)?.stack;
      this.logger.error(
        `INTERNAL_ERROR: Response headers already sent for exception: ${msg}${
          requestId ? ` (requestId=${requestId})` : ''
        }${request?.method && request?.originalUrl ? ` ${request.method} ${request.originalUrl}` : ''}`,
        stack,
      );
      return;
    }

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred';
    let details: Record<string, unknown> | undefined;

    if (exception instanceof RpcException) {
      const err = exception.getError();
      const nested =
        extractStructuredRpcError(err) ??
        extractStructuredRpcError(exception);
      if (nested) {
        code = nested.code;
        message = nested.message;
        status = HTTP_STATUS_MAP[code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      } else {
        const body =
          typeof err === 'object' && err !== null
            ? (err as Record<string, unknown>)
            : { message: String(err) };
        code = (body.code as string) ?? 'INTERNAL_ERROR';
        message =
          (typeof body.message === 'string' ? body.message : undefined) ??
          message;
        details = body.details as Record<string, unknown> | undefined;
        status = HTTP_STATUS_MAP[code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      }
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'object' && res !== null) {
        const o = res as Record<string, unknown>;
        message = (o.message as string) ?? exception.message;
        code =
          (typeof o.code === 'string' ? o.code : null) ??
          (status === HttpStatus.BAD_REQUEST
            ? 'VALIDATION_ERROR'
            : 'HTTP_ERROR');
        details =
          o.message && Array.isArray(o.message)
            ? { errors: o.message }
            : undefined;
      } else {
        message = exception.message;
      }
    } else if (exception instanceof Error) {
      const nestedErr = extractStructuredRpcError(exception);
      if (nestedErr) {
        code = nestedErr.code;
        message = nestedErr.message;
        status = HTTP_STATUS_MAP[code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      } else {
      message = exception.message;
      // RPC errors from microservices: check response, error, or parse message as JSON
      const errObj = exception as Error & {
        response?: unknown;
        error?: unknown;
        data?: unknown;
      };
      let payload: unknown = errObj.response ?? errObj.error ?? errObj.data;
      if (typeof payload !== 'object' || payload === null) {
        const msg =
          typeof exception.message === 'string' ? exception.message.trim() : '';
        if (msg.startsWith('{') && msg.endsWith('}')) {
          try {
            payload = JSON.parse(msg) as Record<string, unknown>;
          } catch {
            payload = null;
          }
        }
      }
      const body =
        typeof payload === 'object' && payload !== null
          ? (payload as Record<string, unknown>)
          : null;
      if (
        body &&
        typeof body.code === 'string' &&
        typeof body.message === 'string'
      ) {
        code = body.code;
        message = body.message;
        details = body.details as Record<string, unknown> | undefined;
        status = HTTP_STATUS_MAP[code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      } else {
        this.logger.error(
          `INTERNAL_ERROR: ${exception.message}`,
          exception.stack,
        );
      }
      }
    } else {
      const nestedUnk = extractStructuredRpcError(exception);
      if (nestedUnk) {
        code = nestedUnk.code;
        message = nestedUnk.message;
        status = HTTP_STATUS_MAP[code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      } else {
        this.logger.error(
          `Unhandled exception type: ${typeof exception}`,
          exception instanceof Error ? exception.stack : undefined,
        );
      }
    }

    response.status(status).json({
      success: false,
      error: {
        code,
        message,
        ...(details && { details }),
        ...(requestId && { requestId }),
      },
    });
  }
}

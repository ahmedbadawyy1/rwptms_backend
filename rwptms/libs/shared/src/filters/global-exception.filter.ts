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

const NEST_META_KEYS = new Set(['statusCode', 'error', 'message']);

function defaultCodeForStatus(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'VALIDATION_ERROR';
    case HttpStatus.UNAUTHORIZED:
      return 'UNAUTHORIZED';
    case HttpStatus.FORBIDDEN:
      return 'FORBIDDEN';
    case HttpStatus.NOT_FOUND:
      return 'NOT_FOUND';
    case HttpStatus.CONFLICT:
      return 'CONFLICT';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'INVALID_STATE_TRANSITION';
    case HttpStatus.TOO_MANY_REQUESTS:
      return 'RATE_LIMIT_EXCEEDED';
    case HttpStatus.PAYLOAD_TOO_LARGE:
      return 'PAYLOAD_TOO_LARGE';
    case HttpStatus.SERVICE_UNAVAILABLE:
      return 'SERVICE_UNAVAILABLE';
    default:
      return status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR';
  }
}

function extractHttpExceptionPayload(
  exception: HttpException,
): {
  status: number;
  code: string;
  message: string;
  details?: Record<string, unknown>;
  extras: Record<string, unknown>;
} {
  const status = exception.getStatus();
  const res = exception.getResponse();
  let code = defaultCodeForStatus(status);
  let message = exception.message || 'Request failed';
  let details: Record<string, unknown> | undefined;
  const extras: Record<string, unknown> = {};

  if (typeof res === 'string') {
    message = res;
    return { status, code, message, details, extras };
  }

  if (typeof res !== 'object' || res === null) {
    return { status, code, message, details, extras };
  }

  const body = res as Record<string, unknown>;

  if (typeof body.code === 'string' && body.code.trim()) {
    code = body.code.trim();
  }

  if (typeof body.message === 'string' && body.message.trim()) {
    message = body.message.trim();
  } else if (Array.isArray(body.message)) {
    message = 'Validation failed';
    code = 'VALIDATION_ERROR';
    details = { errors: body.message };
  }

  if (body.details && typeof body.details === 'object' && !Array.isArray(body.details)) {
    details = body.details as Record<string, unknown>;
  }

  for (const [key, value] of Object.entries(body)) {
    if (NEST_META_KEYS.has(key) || key === 'code' || key === 'details') continue;
    if (value !== undefined && value !== null) {
      extras[key] = value;
    }
  }

  const mappedStatus = HTTP_STATUS_MAP[code];
  return {
    status: mappedStatus ?? status,
    code,
    message,
    details,
    extras,
  };
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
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
    const orgId = (request as { user?: { orgId?: string } })?.user?.orgId ?? undefined;

    if (response.headersSent) {
      const msg = (exception as Error)?.message ?? 'Unknown error';
      this.logger.error(
        `Response already sent: ${msg}${
          requestId ? ` (request_id=${requestId})` : ''
        }${request?.method && request?.originalUrl ? ` ${request.method} ${request.originalUrl}` : ''}`,
        (exception as Error)?.stack,
      );
      return;
    }

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred';
    let details: Record<string, unknown> | undefined;
    let extras: Record<string, unknown> = {};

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
        for (const [key, value] of Object.entries(body)) {
          if (
            key !== 'code' &&
            key !== 'message' &&
            key !== 'details' &&
            value !== undefined &&
            value !== null
          ) {
            extras[key] = value;
          }
        }
      }
    } else if (exception instanceof HttpException) {
      const parsed = extractHttpExceptionPayload(exception);
      status = parsed.status;
      code = parsed.code;
      message = parsed.message;
      details = parsed.details;
      extras = parsed.extras;
    } else if (exception instanceof Error) {
      const nestedErr = extractStructuredRpcError(exception);
      if (nestedErr) {
        code = nestedErr.code;
        message = nestedErr.message;
        status = HTTP_STATUS_MAP[code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      } else {
        message = exception.message;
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
          for (const [key, value] of Object.entries(body)) {
            if (
              key !== 'code' &&
              key !== 'message' &&
              key !== 'details' &&
              value !== undefined &&
              value !== null
            ) {
              extras[key] = value;
            }
          }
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

    // Structured log line for log aggregators (Loki, CloudWatch, etc.)
    if (status >= 500) {
      this.logger.error(
        JSON.stringify({
          event: 'http_error',
          status,
          code,
          request_id: requestId,
          org_id: orgId,
          method: request?.method,
          path: request?.originalUrl,
          message,
        }),
        exception instanceof Error ? exception.stack : undefined,
      );
    } else if (status >= 400 && status !== 401 && status !== 403) {
      this.logger.warn(
        JSON.stringify({
          event: 'http_client_error',
          status,
          code,
          request_id: requestId,
          org_id: orgId,
          path: request?.originalUrl,
        }),
      );
    }

    response.status(status).json({
      success: false,
      error: {
        code,
        message,
        ...extras,
        ...(details ? { details } : {}),
        ...(requestId ? { request_id: requestId } : {}),
      },
    });
  }
}

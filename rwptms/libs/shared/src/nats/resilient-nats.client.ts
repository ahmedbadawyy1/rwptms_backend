import { ClientProxy, RpcException } from '@nestjs/microservices';
import { Observable, TimeoutError, throwError, firstValueFrom } from 'rxjs';
import { catchError, timeout, tap } from 'rxjs/operators';
import { CircuitBreakerRegistry } from './circuit-breaker';

const DEFAULT_RPC_TIMEOUT_MS = 8_000;

export type ResilientNatsOptions = {
  serviceKey: string;
  timeoutMs?: number;
  registry?: CircuitBreakerRegistry;
};

/** Wrap a Nest ClientProxy with RPC timeout + per-service circuit breaker. */
export function wrapResilientNatsClient(
  inner: ClientProxy,
  options: ResilientNatsOptions,
): ClientProxy {
  const registry = options.registry ?? new CircuitBreakerRegistry();
  const breaker = registry.get(options.serviceKey);
  const timeoutMs = options.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;

  return new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop === 'send') {
        return <TResult = unknown, TInput = unknown>(
          pattern: unknown,
          data: TInput,
        ): Observable<TResult> => {
          if (!breaker.canExecute()) {
            return throwError(
              () =>
                new RpcException({
                  code: 'SERVICE_UNAVAILABLE',
                  message: `Downstream ${options.serviceKey} circuit open`,
                }),
            );
          }

          return target.send<TResult, TInput>(pattern, data).pipe(
            timeout(timeoutMs),
            tap({
              next: () => breaker.recordSuccess(),
              error: () => breaker.recordFailure(),
            }),
            catchError((err: unknown) => {
              if (err instanceof TimeoutError) {
                return throwError(
                  () =>
                    new RpcException({
                      code: 'DOWNSTREAM_TIMEOUT',
                      message: `Downstream ${options.serviceKey} timed out after ${timeoutMs}ms`,
                    }),
                );
              }
              return throwError(() => err);
            }),
          );
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as ClientProxy;
}

export function getDefaultNatsRpcTimeoutMs(
  envValue: string | undefined,
): number {
  const parsed = Number(envValue);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_RPC_TIMEOUT_MS;
}

export type NatsSendOptions = {
  timeoutMs?: number;
  serviceKey?: string;
  registry?: CircuitBreakerRegistry;
};

/** Promise helper for microservices calling NATS with timeout. */
export async function natsSend<T>(
  client: ClientProxy,
  pattern: string,
  payload: unknown,
  options?: NatsSendOptions,
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
  const sendClient =
    options?.serviceKey != null
      ? wrapResilientNatsClient(client, {
          serviceKey: options.serviceKey,
          timeoutMs,
          registry: options.registry,
        })
      : client;

  return firstValueFrom(
    sendClient.send<T>(pattern, payload).pipe(
      timeout(timeoutMs),
      catchError((err: unknown) => {
        if (err instanceof TimeoutError) {
          return throwError(
            () =>
              new RpcException({
                code: 'DOWNSTREAM_TIMEOUT',
                message: `NATS RPC timed out after ${timeoutMs}ms`,
              }),
          );
        }
        return throwError(() => err);
      }),
    ),
  );
}

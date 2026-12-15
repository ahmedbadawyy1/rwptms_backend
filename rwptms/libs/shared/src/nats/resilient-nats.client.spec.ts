import { CircuitBreaker } from './circuit-breaker';
import {
  getDefaultNatsRpcTimeoutMs,
  isDownstreamOutage,
  wrapResilientNatsClient,
} from './resilient-nats.client';
import { of, throwError } from 'rxjs';
import { delay } from 'rxjs/operators';
import { RpcException } from '@nestjs/microservices';
import { CircuitBreakerRegistry } from './circuit-breaker';

describe('CircuitBreaker', () => {
  it('opens after threshold failures in window', () => {
    const breaker = new CircuitBreaker(3, 30_000, 15_000);
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.canExecute()).toBe(true);
    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');
    expect(breaker.canExecute()).toBe(false);
  });

  it('closes after success', () => {
    const breaker = new CircuitBreaker(2, 30_000, 15_000);
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');
    breaker.recordSuccess();
    expect(breaker.getState()).toBe('closed');
    expect(breaker.canExecute()).toBe(true);
  });
});

describe('wrapResilientNatsClient', () => {
  it('maps RPC timeout to DOWNSTREAM_TIMEOUT', (done) => {
    const inner = {
      send: () => of({ ok: true }).pipe(delay(50)),
      emit: jest.fn(),
      connect: jest.fn(),
      close: jest.fn(),
    };
    const wrapped = wrapResilientNatsClient(inner as never, {
      serviceKey: 'TIME_SERVICE',
      timeoutMs: 5,
    });
    wrapped.send('time.ping', {}).subscribe({
      error: (err: RpcException) => {
        const payload = err.getError() as { code?: string };
        expect(payload.code).toBe('DOWNSTREAM_TIMEOUT');
        done();
      },
    });
  });

  it('fails fast when circuit is open', (done) => {
    const inner = {
      send: () => throwError(() => new Error('down')),
      emit: jest.fn(),
      connect: jest.fn(),
      close: jest.fn(),
    };
    const wrapped = wrapResilientNatsClient(inner as never, {
      serviceKey: 'TIME_SERVICE',
      timeoutMs: 100,
    });
    for (let i = 0; i < 5; i++) {
      wrapped.send('time.ping', {}).subscribe({ error: () => undefined });
    }
    wrapped.send('time.ping', {}).subscribe({
      error: (err: RpcException) => {
        const payload = err.getError() as { code?: string };
        expect(payload.code).toBe('SERVICE_UNAVAILABLE');
        done();
      },
    });
  });

  it('does not open the circuit on UNAUTHORIZED login failures', (done) => {
    const registry = new CircuitBreakerRegistry();
    const inner = {
      send: () =>
        throwError(
          () =>
            new RpcException({
              code: 'UNAUTHORIZED',
              message: 'Invalid credentials',
            }),
        ),
      emit: jest.fn(),
      connect: jest.fn(),
      close: jest.fn(),
    };
    const wrapped = wrapResilientNatsClient(inner as never, {
      serviceKey: 'AUTH_SERVICE',
      timeoutMs: 100,
      registry,
    });
    let remaining = 6;
    const onDone = () => {
      remaining -= 1;
      if (remaining > 0) return;
      expect(registry.get('AUTH_SERVICE').getState()).toBe('closed');
      expect(registry.get('AUTH_SERVICE').canExecute()).toBe(true);
      done();
    };
    for (let i = 0; i < 6; i++) {
      wrapped.send('auth.login', {}).subscribe({
        error: () => onDone(),
      });
    }
  });
});

describe('isDownstreamOutage', () => {
  it('treats UNAUTHORIZED as a business error', () => {
    expect(
      isDownstreamOutage(
        new RpcException({ code: 'UNAUTHORIZED', message: 'Invalid credentials' }),
      ),
    ).toBe(false);
  });

  it('treats bare Errors as outages', () => {
    expect(isDownstreamOutage(new Error('NATS connection lost'))).toBe(true);
  });
});

describe('getDefaultNatsRpcTimeoutMs', () => {
  it('defaults to 8000ms', () => {
    expect(getDefaultNatsRpcTimeoutMs(undefined)).toBe(8000);
  });
  it('parses env override', () => {
    expect(getDefaultNatsRpcTimeoutMs('12000')).toBe(12000);
  });
});

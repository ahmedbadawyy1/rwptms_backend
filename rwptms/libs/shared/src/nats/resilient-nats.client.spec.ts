import { CircuitBreaker } from './circuit-breaker';
import {
  getDefaultNatsRpcTimeoutMs,
  wrapResilientNatsClient,
} from './resilient-nats.client';
import { of, throwError, TimeoutError } from 'rxjs';
import { delay } from 'rxjs/operators';
import { RpcException } from '@nestjs/microservices';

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
});

describe('getDefaultNatsRpcTimeoutMs', () => {
  it('defaults to 8000ms', () => {
    expect(getDefaultNatsRpcTimeoutMs(undefined)).toBe(8000);
  });
  it('parses env override', () => {
    expect(getDefaultNatsRpcTimeoutMs('12000')).toBe(12000);
  });
});

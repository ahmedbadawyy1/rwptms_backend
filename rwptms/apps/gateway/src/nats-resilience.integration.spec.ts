import { RpcException } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { delay } from 'rxjs/operators';
import { wrapResilientNatsClient } from '@rwptms/shared';

describe('Gateway NATS resilience', () => {
  it('returns 503-class DOWNSTREAM_TIMEOUT within configured timeout', (done) => {
    const inner = {
      send: () => of({ ok: true }).pipe(delay(200)),
      emit: jest.fn(),
      connect: jest.fn(),
      close: jest.fn(),
    };
    const start = Date.now();
    const wrapped = wrapResilientNatsClient(inner as never, {
      serviceKey: 'REPORT_SERVICE',
      timeoutMs: 50,
    });
    wrapped.send('report.manager_dashboard', {}).subscribe({
      error: (err: RpcException) => {
        const payload = err.getError() as { code?: string };
        expect(payload.code).toBe('DOWNSTREAM_TIMEOUT');
        expect(Date.now() - start).toBeLessThan(10_000);
        done();
      },
    });
  });
});

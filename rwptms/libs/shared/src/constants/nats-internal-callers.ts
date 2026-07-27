import { RpcException } from '@nestjs/microservices';

/** Trusted internal services allowed to invoke restricted NATS handlers. */
export const NATS_INTERNAL_CALLERS = [
  'gateway',
  'admin-svc',
  'platform-svc',
  'project-svc',
  'compliance-svc',
  'billing-svc',
  'task-svc',
  'user-svc',
  'auth-svc',
  'report-svc',
  'time-svc',
] as const;

export type NatsInternalCaller = (typeof NATS_INTERNAL_CALLERS)[number];

export function assertNatsInternalCaller(
  callerService: string | undefined,
  allowed: readonly string[] = NATS_INTERNAL_CALLERS,
): void {
  const caller = callerService?.trim();
  if (!caller || !allowed.includes(caller)) {
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Internal caller not authorized for this NATS subject',
    });
  }
}

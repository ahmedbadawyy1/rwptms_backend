import { RpcException } from '@nestjs/microservices';
import { validate as validateUuid } from 'uuid';

/** Ensures org id is present for UUID columns; avoids Postgres 22P02 on empty string. */
export function assertOrgId(orgId: string | undefined): string {
  const raw = orgId?.trim() ?? '';
  if (!raw || !validateUuid(raw)) {
    throw new RpcException({
      code: 'MISSING_ORG_CONTEXT',
      message: 'orgId must be a non-empty UUID',
    });
  }
  return raw;
}

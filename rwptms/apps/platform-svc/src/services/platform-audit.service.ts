import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PlatformAuditEvent } from '../entities';

const SENSITIVE_KEYS = ['password_hash', 'token_hash', 'access_token', 'refresh_token', 'secret'];

function redact(obj: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!obj) return obj;
  const out = { ...obj };
  for (const key of SENSITIVE_KEYS) {
    if (key in out) out[key] = '[REDACTED]';
  }
  return out;
}

@Injectable()
export class PlatformAuditService {
  constructor(
    @InjectRepository(PlatformAuditEvent)
    private readonly auditRepo: Repository<PlatformAuditEvent>,
  ) {}

  async log(dto: {
    operatorId: string;
    operatorEmail: string;
    action: string;
    targetOrgId?: string | null;
    resourceType?: string | null;
    resourceId?: string | null;
    oldValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<void> {
    await this.auditRepo.save(
      this.auditRepo.create({
        operatorId: dto.operatorId,
        operatorEmail: dto.operatorEmail,
        action: dto.action,
        targetOrgId: dto.targetOrgId ?? null,
        resourceType: dto.resourceType ?? null,
        resourceId: dto.resourceId ?? null,
        oldValues: redact(dto.oldValues ?? null),
        newValues: redact(dto.newValues ?? null),
        ipAddress: dto.ipAddress ?? null,
        userAgent: dto.userAgent ?? null,
      }),
    );
  }

  async query(
    filters: {
      operatorId?: string;
      targetOrgId?: string;
      action?: string;
      startDate?: string;
      endDate?: string;
    },
    pagination: { page?: number; limit?: number },
  ): Promise<{ data: PlatformAuditEvent[]; total: number; page: number; limit: number }> {
    const page = Math.max(1, pagination.page ?? 1);
    const limit = Math.min(100, pagination.limit ?? 50);
    const qb = this.auditRepo.createQueryBuilder('ev').orderBy('ev.created_at', 'DESC');

    if (filters.operatorId) qb.andWhere('ev.operator_id = :op', { op: filters.operatorId });
    if (filters.targetOrgId) qb.andWhere('ev.target_org_id = :org', { org: filters.targetOrgId });
    if (filters.action) qb.andWhere('ev.action ILIKE :action', { action: `%${filters.action}%` });
    if (filters.startDate) qb.andWhere('ev.created_at >= :start', { start: filters.startDate });
    if (filters.endDate) qb.andWhere('ev.created_at <= :end', { end: filters.endDate });

    const [data, total] = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { data, total, page, limit };
  }
}

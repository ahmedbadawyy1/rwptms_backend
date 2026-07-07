import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditLog } from '../entities';

const SENSITIVE_KEYS = [
  'password_hash',
  'mfa_secret',
  'token_hash',
  'access_token',
  'refresh_token',
  'secret',
];

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly auditRepo: Repository<AuditLog>,
  ) {}

  redactSensitiveFields(
    obj: Record<string, unknown> | null,
  ): Record<string, unknown> | null {
    if (obj == null || typeof obj !== 'object') return obj;
    const out = { ...obj };
    for (const key of SENSITIVE_KEYS) {
      if (key in out) (out as Record<string, unknown>)[key] = '[REDACTED]';
    }
    for (const [k, v] of Object.entries(out)) {
      if (
        v != null &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        !(v instanceof Date)
      ) {
        (out as Record<string, unknown>)[k] = this.redactSensitiveFields(
          v as Record<string, unknown>,
        );
      }
    }
    return out;
  }

  async createLog(dto: {
    organizationId: string;
    userId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    oldValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<AuditLog> {
    const log = this.auditRepo.create({
      organizationId: dto.organizationId,
      userId: dto.userId ?? null,
      action: dto.action,
      resourceType: dto.resourceType,
      resourceId: dto.resourceId ?? null,
      oldValues: dto.oldValues ?? null,
      newValues: dto.newValues ?? null,
      ipAddress: dto.ipAddress ?? null,
      userAgent: dto.userAgent ?? null,
    });
    return this.auditRepo.save(log);
  }

  async queryLogs(
    filters: {
      organizationId: string;
      userId?: string;
      action?: string;
      resourceType?: string;
      startDate?: string;
      endDate?: string;
    },
    pagination: { page?: number; limit?: number },
  ): Promise<{ data: AuditLog[]; total: number }> {
    const page = Math.max(1, pagination.page ?? 1);
    const limit = Math.max(1, Math.min(pagination.limit ?? 20, 100));
    const skip = (page - 1) * limit;

    const qb = this.auditRepo
      .createQueryBuilder('a')
      .where('a.organization_id = :organizationId', {
        organizationId: filters.organizationId,
      });

    if (filters.userId)
      qb.andWhere('a.user_id = :userId', { userId: filters.userId });
    if (filters.action)
      qb.andWhere('a.action = :action', { action: filters.action });
    if (filters.resourceType)
      qb.andWhere('a.resource_type = :resourceType', {
        resourceType: filters.resourceType,
      });
    if (filters.startDate)
      qb.andWhere('a.performed_at >= :startDate', {
        startDate: filters.startDate,
      });
    if (filters.endDate)
      qb.andWhere('a.performed_at <= :endDate', { endDate: filters.endDate });

    const total = await qb.getCount();
    const rows = await qb
      .orderBy('a.performed_at', 'DESC')
      .skip(skip)
      .take(limit)
      .getMany();

    return {
      data: rows.map((r) => ({
        ...r,
        oldValues: this.redactSensitiveFields(r.oldValues),
        newValues: this.redactSensitiveFields(r.newValues),
      })) as AuditLog[],
      total,
    };
  }

  async getById(id: string, organizationId: string): Promise<AuditLog | null> {
    const log = await this.auditRepo.findOne({
      where: { id, organizationId },
    });
    if (!log) return null;
    return {
      ...log,
      oldValues: this.redactSensitiveFields(log.oldValues),
      newValues: this.redactSensitiveFields(log.newValues),
    } as AuditLog;
  }

  async exportLogs(
    organizationId: string,
    startDate?: string,
    endDate?: string,
  ): Promise<{ items: AuditLog[]; exportedAt: string }> {
    const qb = this.auditRepo
      .createQueryBuilder('a')
      .where('a.organization_id = :organizationId', { organizationId });
    if (startDate)
      qb.andWhere('a.performed_at >= :startDate', { startDate });
    if (endDate)
      qb.andWhere('a.performed_at <= :endDate', { endDate });
    const rows = await qb.orderBy('a.performed_at', 'DESC').take(10000).getMany();
    return {
      items: rows.map((r) => ({
        ...r,
        oldValues: this.redactSensitiveFields(r.oldValues),
        newValues: this.redactSensitiveFields(r.newValues),
      })) as AuditLog[],
      exportedAt: new Date().toISOString(),
    };
  }

  /** Purge audit rows older than retentionDays (default 90). */
  async purgeExpired(retentionDays = 90): Promise<number> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - retentionDays);
    const result = await this.auditRepo
      .createQueryBuilder()
      .delete()
      .where('performed_at < :cutoff', { cutoff: cutoff.toISOString() })
      .execute();
    return result.affected ?? 0;
  }
}

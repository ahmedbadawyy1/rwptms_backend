import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { MonitoringPolicy, PolicyAcknowledgement } from '../entities';
import { AuditService } from './audit.service';

export type UpdatePolicyDto = {
  screenshotsEnabled?: boolean;
  screenshotIntervalMins?: number;
  screenshotRetentionDays?: number;
  idleThresholdMins?: number;
  trackWindowTitles?: boolean;
  employeesCanViewOwn?: boolean;
};

@Injectable()
export class PolicyService {
  constructor(
    @InjectRepository(MonitoringPolicy)
    private readonly policyRepo: Repository<MonitoringPolicy>,
    @InjectRepository(PolicyAcknowledgement)
    private readonly ackRepo: Repository<PolicyAcknowledgement>,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    private readonly auditService: AuditService,
  ) {}

  async listAcknowledgements(
    orgId: string,
    pagination: { page: number; limit: number },
  ): Promise<{
    data: PolicyAcknowledgement[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, pagination.page);
    const limit = Math.max(1, Math.min(pagination.limit, 100));
    const skip = (page - 1) * limit;
    const [data, total] = await this.ackRepo.findAndCount({
      where: { organizationId: orgId },
      order: { acknowledgedAt: 'DESC' },
      skip,
      take: limit,
    });
    return { data, total, page, limit };
  }

  async getPolicy(orgId: string): Promise<MonitoringPolicy> {
    let policy = await this.policyRepo.findOne({
      where: { organizationId: orgId },
    });
    if (!policy) {
      policy = this.policyRepo.create({
        organizationId: orgId,
        screenshotsEnabled: false,
        screenshotIntervalMins: 10,
        screenshotRetentionDays: 30,
        idleThresholdMins: 5,
        trackWindowTitles: true,
        employeesCanViewOwn: true,
        policyVersion: 1,
      });
      await this.policyRepo.save(policy);
    }
    return policy;
  }

  async updatePolicy(
    orgId: string,
    dto: UpdatePolicyDto,
    userId: string,
    options?: {
      ipAddress?: string;
      userAgent?: string;
      planSupportsScreenshots?: boolean;
    },
  ): Promise<MonitoringPolicy> {
    const intervalMins = dto.screenshotIntervalMins;
    const retentionDays = dto.screenshotRetentionDays;
    const idleMins = dto.idleThresholdMins;

    if (intervalMins != null && (intervalMins < 1 || intervalMins > 60)) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'screenshotIntervalMins must be 1-60' });
    }
    if (retentionDays != null && (retentionDays < 7 || retentionDays > 365)) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'screenshotRetentionDays must be 7-365' });
    }
    if (idleMins != null && (idleMins < 1 || idleMins > 30)) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'idleThresholdMins must be 1-30' });
    }

    const current = await this.getPolicy(orgId);
    if (
      dto.screenshotsEnabled === true &&
      current.screenshotsEnabled !== true
    ) {
      if (options?.planSupportsScreenshots === false) {
        throw new RpcException({ code: 'FEATURE_NOT_AVAILABLE', message: 'Org plan does not support screenshots' });
      }
    }

    const oldPolicy = { ...current };
    const updates: Partial<MonitoringPolicy> = {};
    if (dto.screenshotsEnabled !== undefined)
      updates.screenshotsEnabled = dto.screenshotsEnabled;
    if (dto.screenshotIntervalMins !== undefined)
      updates.screenshotIntervalMins = dto.screenshotIntervalMins;
    if (dto.screenshotRetentionDays !== undefined)
      updates.screenshotRetentionDays = dto.screenshotRetentionDays;
    if (dto.idleThresholdMins !== undefined)
      updates.idleThresholdMins = dto.idleThresholdMins;
    if (dto.trackWindowTitles !== undefined)
      updates.trackWindowTitles = dto.trackWindowTitles;
    if (dto.employeesCanViewOwn !== undefined)
      updates.employeesCanViewOwn = dto.employeesCanViewOwn;

    if (Object.keys(updates).length === 0) return current;

    updates.policyVersion = current.policyVersion + 1;
    updates.policyAcknowledgedAt = null;
    await this.policyRepo.update(current.id, updates);

    const newPolicy = await this.policyRepo.findOne({
      where: { id: current.id },
    });
    if (!newPolicy) throw new RpcException({ code: 'INTERNAL_ERROR', message: 'Policy not found after update' });
    this.eventClient.emit('policy.updated', {
      orgId,
      newPolicy,
      policyVersion: newPolicy.policyVersion,
    });

    await this.ackRepo.delete({ organizationId: orgId });

    await this.auditService.createLog({
      organizationId: orgId,
      userId,
      action: 'config_change',
      resourceType: 'monitoring_policy',
      resourceId: current.id,
      oldValues: this.auditService.redactSensitiveFields(
        oldPolicy as unknown as Record<string, unknown>,
      ),
      newValues: this.auditService.redactSensitiveFields(
        newPolicy as unknown as Record<string, unknown>,
      ),
      ipAddress: options?.ipAddress ?? null,
      userAgent: options?.userAgent ?? null,
    });

    return newPolicy;
  }
}

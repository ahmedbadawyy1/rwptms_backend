import { Controller, Inject } from '@nestjs/common';
import {
  EventPattern,
  MessagePattern,
  Payload,
  RpcException,
} from '@nestjs/microservices';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditService } from './services/audit.service';
import { PolicyService } from './services/policy.service';
import { AgentVersion, AuditLog, MonitoringPolicy, PolicyAcknowledgement } from './entities';

const SUPER_ADMIN = UserRole.SUPER_ADMIN;
const PLATFORM_ROLES = new Set(['platform_admin', 'platform_support']);

@Controller()
export class AdminSvcController {
  constructor(
    private readonly auditService: AuditService,
    private readonly policyService: PolicyService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @InjectRepository(AgentVersion)
    private readonly agentVersionRepo: Repository<AgentVersion>,
    @InjectRepository(AuditLog)
    private readonly auditRepo: Repository<AuditLog>,
    @InjectRepository(MonitoringPolicy)
    private readonly monitoringPolicyRepo: Repository<MonitoringPolicy>,
    @InjectRepository(PolicyAcknowledgement)
    private readonly policyAckRepo: Repository<PolicyAcknowledgement>,
  ) {}

  @EventPattern('audit.log')
  async handleAuditLog(
    @Payload()
    payload: {
      userId?: string | null;
      orgId?: string | null;
      // Generic HTTP-level fields emitted by AuditInterceptor
      method?: string;
      path?: string;
      statusCode?: number;
      ip?: string | null;
      requestId?: string | null;
      timestamp?: string;
      // Rich, business-level fields emitted explicitly by a service.
      // When present they describe a semantic action (e.g. set-default-shift)
      // and override the default `http_request` action so audit search and
      // compliance review can find them by resource type / resource id.
      action?: string;
      resourceType?: string;
      resourceId?: string | null;
      oldValues?: Record<string, unknown> | null;
      newValues?: Record<string, unknown> | null;
      userAgent?: string | null;
    },
  ): Promise<void> {
    if (!payload.orgId) return;
    try {
      const isRich =
        typeof payload.action === 'string' &&
        typeof payload.resourceType === 'string';

      await this.auditService.createLog({
        organizationId: payload.orgId,
        userId: payload.userId ?? null,
        action: isRich ? payload.action! : 'http_request',
        resourceType: isRich ? payload.resourceType! : 'api',
        resourceId: payload.resourceId ?? null,
        oldValues: payload.oldValues ?? null,
        newValues: isRich
          ? (payload.newValues ?? {
              method: payload.method,
              path: payload.path,
              statusCode: payload.statusCode,
              requestId: payload.requestId,
            })
          : {
              method: payload.method,
              path: payload.path,
              statusCode: payload.statusCode,
              requestId: payload.requestId,
            },
        ipAddress: payload.ip ?? null,
        userAgent: payload.userAgent ?? null,
      });
    } catch {
      // Fire-and-forget: do not block or throw
    }
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.GET_POLICY)
  async getPolicy(@Payload() payload: { userId: string; orgId: string }) {
    return this.policyService.getPolicy(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.UPDATE_POLICY)
  async updatePolicy(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      screenshotsEnabled?: boolean;
      intervalMins?: number;
      retentionDays?: number;
      idleThresholdMins?: number;
      trackWindowTitles?: boolean;
      employeesCanViewOwn?: boolean;
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    let planSupportsScreenshots: boolean | undefined;
    if (payload.screenshotsEnabled === true) {
      try {
        const result = await firstValueFrom(
          this.billingClient.send(NATS_PATTERNS.BILLING.CHECK_FEATURE, {
            orgId: payload.orgId,
            featureKey: 'monitor.screenshots',
          }),
        );
        planSupportsScreenshots = result?.allowed === true;
      } catch {
        planSupportsScreenshots = false;
      }
    }
    const dto = {
      screenshotsEnabled: payload.screenshotsEnabled,
      screenshotIntervalMins: payload.intervalMins,
      screenshotRetentionDays: payload.retentionDays,
      idleThresholdMins: payload.idleThresholdMins,
      trackWindowTitles: payload.trackWindowTitles,
      employeesCanViewOwn: payload.employeesCanViewOwn,
    };
    try {
      return await this.policyService.updatePolicy(
        payload.orgId,
        dto,
        payload.userId,
        {
          ipAddress: payload.ipAddress,
          userAgent: payload.userAgent,
          planSupportsScreenshots,
        },
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Policy update failed';
      throw new RpcException({ code: 'BAD_REQUEST', message });
    }
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.LIST_POLICY_ACKNOWLEDGEMENTS)
  async listPolicyAcknowledgements(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.max(1, Math.min(payload.limit ?? 20, 100));
    const result = await this.policyService.listAcknowledgements(
      payload.orgId,
      { page, limit },
    );
    return result;
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.LIST_AUDIT_LOGS)
  async listAuditLogs(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number;
      limit?: number;
      filterUserId?: string;
      action?: string;
      resourceType?: string;
      startDate?: string;
      endDate?: string;
    },
  ) {
    const {
      orgId,
      page,
      limit,
      filterUserId,
      action,
      resourceType,
      startDate,
      endDate,
    } = payload;
    return this.auditService.queryLogs(
      {
        organizationId: orgId,
        userId: filterUserId,
        action,
        resourceType,
        startDate,
        endDate,
      },
      { page, limit },
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.EXPORT_AUDIT_LOGS)
  async exportAuditLogs(
    @Payload()
    payload: {
      orgId: string;
      startDate?: string;
      endDate?: string;
    },
  ) {
    return this.auditService.exportLogs(
      payload.orgId,
      payload.startDate,
      payload.endDate,
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.GET_AUDIT_LOG)
  async getAuditLog(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    const log = await this.auditService.getById(payload.id, payload.orgId);
    if (!log)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Audit log not found',
      });
    return log;
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.LIST_AGENT_INSTALLATIONS)
  async listAgentInstallations(
    @Payload() payload: { userId: string; orgId: string },
  ) {
    return firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.LIST_INSTALLATIONS_FOR_ORG, {
        orgId: payload.orgId,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.DEREGISTER_AGENT)
  async deregisterAgent(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    return firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.DEREGISTER_INSTALLATION, {
        id: payload.id,
        orgId: payload.orgId,
      }),
    );
  }

  private assertSuperAdmin(role: string | undefined): void {
    // Accept both legacy super_admin (customer plane, deprecated) and new platform roles.
    if (role !== SUPER_ADMIN && !PLATFORM_ROLES.has(role ?? '')) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Platform operator role required',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.LIST_ORGS)
  async listOrgs(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      role?: string;
      page?: number;
      limit?: number;
      search?: string;
      isActive?: boolean;
    },
  ) {
    this.assertSuperAdmin(payload.role);
    return firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_ORGS, {
        page: payload.page,
        limit: payload.limit,
        search: payload.search,
        isActive: payload.isActive,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.GET_ORG)
  async getOrg(
    @Payload()
    payload: { userId: string; orgId: string; role?: string; targetOrgId: string },
  ) {
    this.assertSuperAdmin(payload.role);
    return firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ORG_BY_ID, {
        orgId: payload.targetOrgId,
        callerService: 'admin-svc',
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.UPDATE_ORG_STATUS)
  async updateOrgStatus(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      role?: string;
      targetOrgId: string;
      isActive: boolean;
    },
  ) {
    this.assertSuperAdmin(payload.role);
    return firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_ORG_STATUS, {
        targetOrgId: payload.targetOrgId,
        isActive: payload.isActive,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.UPDATE_ORG_TENANT)
  async updateOrgTenant(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      role?: string;
      targetOrgId: string;
      tenantTier?: string;
      dbConnectionKey?: string | null;
      customDomain?: string | null;
    },
  ) {
    this.assertSuperAdmin(payload.role);
    const { userId, orgId, role, targetOrgId, ...rest } = payload;
    return firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_ORG_TENANT, {
        targetOrgId,
        ...rest,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.UPDATE_ORG_PLAN)
  async updateOrgPlan(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      role?: string;
      targetOrgId: string;
      plan?: string;
      maxUsers?: number;
    },
  ) {
    this.assertSuperAdmin(payload.role);
    return firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.UPDATE_ORG_PLAN, {
        targetOrgId: payload.targetOrgId,
        plan: payload.plan,
        maxUsers: payload.maxUsers,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.SYSTEM_STATS)
  async systemStats(
    @Payload() payload: { userId: string; orgId: string; role?: string },
  ) {
    this.assertSuperAdmin(payload.role);
    let totalOrgs = 0;
    let totalUsers = 0;
    let activeOrgs = 0;
    let inactiveOrgs = 0;
    try {
      const stats = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.PLATFORM_STATS, {}),
      );
      totalOrgs = stats?.totalOrgs ?? 0;
      totalUsers = stats?.totalUsers ?? 0;
      activeOrgs = stats?.activeOrgs ?? 0;
      inactiveOrgs = stats?.inactiveOrgs ?? 0;
    } catch {
      // ignore
    }
    return {
      totalOrgs,
      totalUsers,
      activeOrgs,
      inactiveOrgs,
      activeSessionsNow: 0,
      uptime: process.uptime(),
    };
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.PUBLISH_AGENT_VERSION)
  async publishAgentVersion(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      role?: string;
      version: string;
      platform?: string;
      releaseNotes?: string;
      downloadUrl?: string;
      checksum?: string;
      isMandatory?: boolean;
    },
  ) {
    this.assertSuperAdmin(payload.role);
    const platform = payload.platform ?? 'all';
    if (!['windows', 'macos', 'linux', 'all'].includes(platform)) {
      throw new RpcException({
        code: 'BAD_REQUEST',
        message: 'Invalid platform',
      });
    }
    const record = this.agentVersionRepo.create({
      version: payload.version,
      platform,
      releaseNotes: payload.releaseNotes ?? null,
      downloadUrl: payload.downloadUrl ?? null,
      checksum: payload.checksum ?? null,
      isMandatory: payload.isMandatory ?? false,
    });
    await this.agentVersionRepo.save(record);
    return record;
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const [auditExport, policy, acknowledgements] = await Promise.all([
      this.auditService.exportLogs(orgId),
      this.policyService.getPolicy(orgId),
      this.policyService.listAcknowledgements(orgId, { page: 1, limit: 1000 }),
    ]);
    return {
      auditLogs: auditExport.items,
      policy,
      acknowledgements: acknowledgements.data,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.ADMIN.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const [audit, policy, acks] = await Promise.all([
      this.auditRepo.delete({ organizationId: orgId }),
      this.monitoringPolicyRepo.delete({ organizationId: orgId }),
      this.policyAckRepo.delete({ organizationId: orgId }),
    ]);
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      auditLogsRemoved: audit.affected ?? 0,
      policiesRemoved: policy.affected ?? 0,
      acknowledgementsRemoved: acks.affected ?? 0,
    };
  }
}

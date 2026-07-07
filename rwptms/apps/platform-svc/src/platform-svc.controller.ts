import { Controller, Logger } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { PlatformAuthService } from './services/platform-auth.service';
import { PlatformTokenService } from './services/platform-token.service';
import { PlatformAuditService } from './services/platform-audit.service';
import { PlatformProvisionService } from './services/platform-provision.service';
import { PlatformOperatorRole, PlatformOperatorStatus } from './entities';

const P = NATS_PATTERNS.PLATFORM;

@Controller()
export class PlatformSvcController {
  private readonly logger = new Logger(PlatformSvcController.name);

  constructor(
    private readonly authService: PlatformAuthService,
    private readonly tokenService: PlatformTokenService,
    private readonly auditService: PlatformAuditService,
    private readonly provisionService: PlatformProvisionService,
  ) {}

  @MessagePattern(P.AUTH_LOGIN)
  async login(
    @Payload()
    payload: {
      email: string;
      password: string;
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    return this.authService.login(
      payload.email,
      payload.password,
      payload.ipAddress,
      payload.userAgent,
    );
  }

  @MessagePattern(P.AUTH_REFRESH)
  async refresh(
    @Payload()
    payload: {
      refreshToken: string;
      ipAddress?: string;
      userAgent?: string;
    },
  ) {
    return this.tokenService.refreshTokens(
      payload.refreshToken,
      payload.ipAddress,
      payload.userAgent,
    );
  }

  @MessagePattern(P.AUTH_LOGOUT)
  async logout(@Payload() payload: { operatorId: string }) {
    await this.tokenService.revokeAllForOperator(payload.operatorId);
    return { success: true };
  }

  @MessagePattern(P.GET_OPERATOR)
  async getOperator(@Payload() payload: { operatorId: string }) {
    const op = await this.authService.getOperator(payload.operatorId);
    const { passwordHash: _, ...safe } = op;
    return safe;
  }

  @MessagePattern(P.LIST_OPERATORS)
  async listOperators() {
    const operators = await this.authService.listOperators();
    return operators.map(({ passwordHash: _, ...safe }) => safe);
  }

  @MessagePattern(P.CREATE_OPERATOR)
  async createOperator(
    @Payload()
    payload: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      role: PlatformOperatorRole;
    },
  ) {
    const op = await this.authService.createOperator(payload);
    const { passwordHash: _, ...safe } = op;
    return safe;
  }

  @MessagePattern(P.UPDATE_OPERATOR_STATUS)
  async updateOperatorStatus(
    @Payload()
    payload: { operatorId: string; status: PlatformOperatorStatus },
  ) {
    const op = await this.authService.updateOperatorStatus(
      payload.operatorId,
      payload.status,
    );
    const { passwordHash: _, ...safe } = op;
    return safe;
  }

  @MessagePattern(P.AUDIT_LOG)
  async logAuditEvent(
    @Payload()
    payload: {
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
    },
  ) {
    await this.auditService.log(payload);
    return { success: true };
  }

  @MessagePattern(P.PROVISION_TENANT)
  async provisionTenant(
    @Payload()
    payload: {
      orgName: string;
      adminEmail: string;
      adminFirstName: string;
      adminLastName: string;
      timezone?: string;
      planSlug?: string;
      seats?: number;
      billingInterval?: string;
      sendInviteEmail?: boolean;
      operatorId: string;
      operatorEmail?: string;
    },
  ) {
    return this.provisionService.provisionTenant(payload);
  }

  @MessagePattern(P.LIST_AUDIT_EVENTS)
  async listAuditEvents(
    @Payload()
    payload: {
      filters?: {
        operatorId?: string;
        targetOrgId?: string;
        action?: string;
        startDate?: string;
        endDate?: string;
      };
      page?: number;
      limit?: number;
    },
  ) {
    return this.auditService.query(payload.filters ?? {}, {
      page: payload.page,
      limit: payload.limit,
    });
  }
}

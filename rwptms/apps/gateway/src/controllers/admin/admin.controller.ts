import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard, RequiresFeature, EntitlementGuard, FeatureKey, AuditAction } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  AdminCollectionResponseDto,
  AdminPaginatedResponseDto,
  AdminSuccessResponseDto,
  UpdatePolicyDto,
} from './dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  AdminSuccessResponseDto,
  AdminCollectionResponseDto,
  AdminPaginatedResponseDto,
)
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
@Controller({ path: 'admin', version: '1' })
@UseGuards(JwtAuthGuard)
export class AdminController {
  constructor(
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private ensureOrgId(user: IAuthUser): string {
    const orgId = user.orgId?.trim();
    if (!orgId) {
      throw new BadRequestException({
        code: 'INVALID_ORG_ID',
        message: 'Missing organization id in authenticated user context',
      });
    }
    return orgId;
  }

  @Get('policy')
  @UseGuards(RolesGuard)
  /** Any org member may read policy (agent/portal UX). Hierarchy: employee+ */
  @Roles(UserRole.EMPLOYEE)
  @ApiOperation({ summary: 'Get org policy' })
  @ApiResponse({ status: 200, description: 'Policy', type: AdminSuccessResponseDto })
  async getPolicy(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const orgId = this.ensureOrgId(user);
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.GET_POLICY, {
        userId: user.userId,
        orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('policy')
  @UseGuards(RolesGuard)
  /** Managers and above may update monitoring/screenshot policy (org_admin, super_admin). */
  @Roles(UserRole.MANAGER)
  @ApiOperation({ summary: 'Update org policy' })
  @ApiResponse({ status: 200, description: 'Updated', type: AdminSuccessResponseDto })
  async updatePolicy(
    @CurrentUser() user: IAuthUser,
    @Body() dto: UpdatePolicyDto,
    @Req() req: { requestId?: string },
  ) {
    const orgId = this.ensureOrgId(user);
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_POLICY, {
        userId: user.userId,
        orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('policy/acknowledgements')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List policy acknowledgements' })
  @ApiResponse({
    status: 200,
    description: 'Paginated list',
    schema: { $ref: getSchemaPath(AdminPaginatedResponseDto) },
  })
  async listPolicyAcknowledgements(
    @CurrentUser() user: IAuthUser,
    @Query() query: { page?: number; limit?: number },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.LIST_POLICY_ACKNOWLEDGEMENTS, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('audit-logs')
  @UseGuards(RolesGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.SECURITY_AUDIT)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List audit logs' })
  @ApiResponse({
    status: 200,
    description: 'Paginated audit logs',
    schema: { $ref: getSchemaPath(AdminPaginatedResponseDto) },
  })
  async listAuditLogs(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: {
      page?: number;
      limit?: number;
      startDate?: string;
      endDate?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.LIST_AUDIT_LOGS, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('audit-logs/export')
  @UseGuards(RolesGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.SECURITY_AUDIT)
  @Roles(UserRole.ORG_ADMIN)
  @AuditAction('audit.exported', 'audit')
  @ApiOperation({ summary: 'Export audit logs (JSON bundle, max 10k rows)' })
  async exportAuditLogs(
    @CurrentUser() user: IAuthUser,
    @Query() query: { startDate?: string; endDate?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.EXPORT_AUDIT_LOGS, {
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('audit-logs/:id')
  @UseGuards(RolesGuard, EntitlementGuard)
  @RequiresFeature(FeatureKey.SECURITY_AUDIT)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Get audit log' })
  @ApiResponse({ status: 200, description: 'Audit log entry', type: AdminSuccessResponseDto })
  async getAuditLog(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.GET_AUDIT_LOG, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('agents')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'List agent installations' })
  @ApiResponse({
    status: 200,
    description: 'Agent list',
    schema: { $ref: getSchemaPath(AdminPaginatedResponseDto) },
  })
  async listAgentInstallations(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.LIST_AGENT_INSTALLATIONS, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('agents/:id/deregister')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiOperation({ summary: 'Deregister agent' })
  @ApiResponse({ status: 200, description: 'Deregistered', type: AdminSuccessResponseDto })
  async deregisterAgent(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.DEREGISTER_AGENT, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

import {
  Body,
  Controller,
  Get,
  Header,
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
  ApiBody,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  AdminPaginatedResponseDto,
  TenantPaginatedResponseDto,
  TenantDetailResponseDto,
  TenantOrgResponseDto,
  SystemStatsResponseDto,
  BackfillDailyReportsResponseDto,
  AgentVersionPublishedResponseDto,
} from './dto';
import {
  ListTenantsQueryDto,
  UpdateOrgStatusDto,
  UpdateOrgTenantDto,
  UpdateOrgPlanDto,
  PublishAgentVersionDto,
  BackfillDailyReportsDto,
} from '../billing/dto';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

/**
 * @deprecated Use /v1/platform/* endpoints instead. These routes require a
 * super_admin customer JWT which is being phased out. They will be removed in
 * the next major release.
 */
@ApiTags('Super Admin (Deprecated — use /v1/platform/*)')
@ApiBearerAuth('access-token')
@ApiExtraModels(
  AdminPaginatedResponseDto,
  TenantPaginatedResponseDto,
  TenantDetailResponseDto,
  TenantOrgResponseDto,
  SystemStatsResponseDto,
  BackfillDailyReportsResponseDto,
  AgentVersionPublishedResponseDto,
)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'super-admin', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class SuperAdminController {
  constructor(
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('orgs')
  @Header('Deprecation', 'true')
  @Header('Link', '</v1/platform/tenants>; rel="successor-version"')
  @ApiOperation({ summary: 'List all orgs (tenants) — DEPRECATED: use GET /v1/platform/tenants' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiQuery({ name: 'search', required: false, example: 'acme' })
  @ApiQuery({ name: 'isActive', required: false, enum: ['true', 'false'] })
  @ApiOkResponse({
    description: 'Paginated tenant list.',
    type: TenantPaginatedResponseDto,
  })
  async listOrgs(
    @CurrentUser() user: IAuthUser,
    @Query() query: ListTenantsQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const isActive =
      query.isActive === 'true' ? true : query.isActive === 'false' ? false : undefined;
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.LIST_ORGS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        page: query.page,
        limit: query.limit,
        search: query.search,
        isActive,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('orgs/:orgId')
  @Header('Deprecation', 'true')
  @Header('Link', '</v1/platform/tenants/:orgId>; rel="successor-version"')
  @ApiOperation({ summary: 'Get tenant detail — DEPRECATED: use GET /v1/platform/tenants/:orgId' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiOkResponse({
    description: 'Org profile, raw subscription, and resolved entitlements.',
    type: TenantDetailResponseDto,
  })
  async getOrg(
    @CurrentUser() user: IAuthUser,
    @Param('orgId') targetOrgId: string,
    @Req() req: { requestId?: string },
  ) {
    const [org, subscription, entitlements] = await Promise.all([
      firstValueFrom(
        this.adminClient.send(NATS_PATTERNS.ADMIN.GET_ORG, {
          userId: user.userId,
          orgId: user.orgId,
          role: user.role,
          targetOrgId,
        }),
      ),
      firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.GET_SUBSCRIPTION, { orgId: targetOrgId }),
      ).catch(() => null),
      firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.GET_ENTITLEMENTS, { orgId: targetOrgId }),
      ).catch(() => null),
    ]);
    return wrapResponse(
      { org, subscription, entitlements },
      undefined,
      this.reqId(req),
    );
  }

  @Patch('orgs/:orgId/status')
  @ApiOperation({ summary: 'Activate or deactivate a tenant workspace' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiBody({ type: UpdateOrgStatusDto })
  @ApiOkResponse({
    description: 'Org status updated.',
    type: TenantOrgResponseDto,
  })
  async updateOrgStatus(
    @CurrentUser() user: IAuthUser,
    @Param('orgId') targetOrgId: string,
    @Body() body: UpdateOrgStatusDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_ORG_STATUS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        targetOrgId,
        isActive: body.isActive,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('orgs/:orgId/tenant')
  @ApiOperation({ summary: 'Update tenant tier / enterprise settings' })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiBody({ type: UpdateOrgTenantDto })
  @ApiOkResponse({
    description: 'Tenant tier and enterprise settings updated.',
    type: TenantOrgResponseDto,
  })
  async updateOrgTenant(
    @CurrentUser() user: IAuthUser,
    @Param('orgId') targetOrgId: string,
    @Body() body: UpdateOrgTenantDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_ORG_TENANT, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        targetOrgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('orgs/:orgId/plan')
  @ApiOperation({
    summary: 'Update org plan (legacy user-svc field)',
    description:
      'Updates the organization.plan and maxUsers fields in user-svc. ' +
      'For billing-aware plan changes, use Plan Builder subscription overrides.',
  })
  @ApiParam({ name: 'orgId', example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab' })
  @ApiBody({ type: UpdateOrgPlanDto })
  @ApiOkResponse({
    description: 'Org plan updated.',
    type: TenantOrgResponseDto,
  })
  async updateOrgPlan(
    @CurrentUser() user: IAuthUser,
    @Param('orgId') targetOrgId: string,
    @Body() body: UpdateOrgPlanDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_ORG_PLAN, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        targetOrgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('stats')
  @ApiOperation({ summary: 'Platform system stats' })
  @ApiOkResponse({
    description: 'Aggregate org/user counts and gateway uptime.',
    type: SystemStatsResponseDto,
  })
  async systemStats(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.SYSTEM_STATS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('agent-versions')
  @ApiOperation({ summary: 'Publish a new desktop agent version' })
  @ApiBody({ type: PublishAgentVersionDto })
  @ApiOkResponse({
    description: 'Agent version published.',
    type: AgentVersionPublishedResponseDto,
  })
  async publishAgentVersion(
    @CurrentUser() user: IAuthUser,
    @Body() body: PublishAgentVersionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.PUBLISH_AGENT_VERSION, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('reports/backfill-daily')
  @ApiOperation({
    summary:
      'Backfill daily productivity rows (all users, optional org; single day or ≤14-day range)',
    description:
      'Replays the daily productivity aggregation cron for past calendar days. ' +
      'Use when production has activity data but productivity_reports is empty.',
  })
  @ApiBody({ type: BackfillDailyReportsDto })
  @ApiOkResponse({
    description: 'Counts of succeeded vs failed user-day regenerations.',
    type: BackfillDailyReportsResponseDto,
  })
  async backfillDailyReports(
    @CurrentUser() user: IAuthUser,
    @Body() body: BackfillDailyReportsDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.BACKFILL_DAILY_REPORTS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiCreatedResponse,
  ApiConflictResponse,
  ApiBadRequestResponse,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import {
  NATS_PATTERNS,
  CurrentPlatformUser,
  PlatformRoles,
  PlatformRolesGuard,
  PlatformOperatorRole,
  rethrowRpcClientError,
} from '@rwptms/shared';
import type { IPlatformRequestUser } from '@rwptms/shared';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Min, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { wrapResponse } from '../../common/helpers/response.helper';
import { PlatformAuthGuard } from '../../auth/platform-auth.guard';
import {
  PlatformAuditInterceptor,
  AuditPlatformAction,
} from '../../common/interceptors/platform-audit.interceptor';

class ProvisionTenantDto {
  @ApiProperty({ example: 'Acme Inc' })
  @IsString()
  @MinLength(2)
  orgName!: string;

  @ApiProperty({ example: 'admin@acme.com' })
  @IsEmail()
  adminEmail!: string;

  @ApiProperty({ example: 'Jane' })
  @IsString()
  adminFirstName!: string;

  @ApiProperty({ example: 'Doe' })
  @IsString()
  adminLastName!: string;

  @ApiPropertyOptional({ example: 'UTC' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ example: 'team', default: 'free' })
  @IsOptional()
  @IsString()
  planSlug?: string;

  @ApiPropertyOptional({ example: 10, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  seats?: number;

  @ApiPropertyOptional({ enum: ['monthly', 'annual'], default: 'monthly' })
  @IsOptional()
  @IsIn(['monthly', 'annual'])
  billingInterval?: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  sendInviteEmail?: boolean;
}

class UpdateTenantStatusDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isActive!: boolean;
}

class ListTenantsQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  @IsInt()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional({ example: 'acme' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsString()
  isActive?: string;
}

@ApiTags('Platform — Tenants')
@ApiBearerAuth('access-token')
@Controller({ path: 'platform/tenants', version: '1' })
@UseGuards(PlatformAuthGuard, PlatformRolesGuard)
@UseInterceptors(PlatformAuditInterceptor)
export class PlatformTenantsController {
  constructor(
    @Inject('PLATFORM_SERVICE') private readonly platformClient: ClientProxy,
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all customer tenants' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'isActive', required: false, enum: ['true', 'false'] })
  @ApiOkResponse({ description: 'Paginated tenant list.' })
  async listTenants(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Query() query: ListTenantsQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const isActive =
      query.isActive === 'true' ? true : query.isActive === 'false' ? false : undefined;
    const [data, subsResult] = await Promise.all([
      firstValueFrom(
        this.adminClient.send(NATS_PATTERNS.ADMIN.LIST_ORGS, {
          userId: operator.operatorId,
          orgId: null,
          role: 'platform_admin',
          page: query.page,
          limit: query.limit,
          search: query.search,
          isActive,
        }),
      ),
      firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.LIST_ALL_SUBSCRIPTIONS, {
          page: 1,
          limit: 500,
        }),
      ).catch(() => ({ items: [] as Array<Record<string, unknown>> })),
    ]);

    type BillingSubRow = {
      orgId: string;
      planSlug: string | null;
      status?: string;
      seatsPurchased?: number;
    };
    const subByOrg = new Map(
      ((subsResult.items ?? []) as BillingSubRow[]).map((s) => [s.orgId, s]),
    );
    const items = Array.isArray(data.data) ? data.data : [];
    const enriched = {
      ...data,
      data: items.map((org: { id: string; plan?: string }) => {
        const sub = subByOrg.get(org.id);
        if (!sub) return org;
        return {
          ...org,
          plan: sub.planSlug ?? org.plan,
          subscriptionStatus: sub.status,
          seatsPurchased: sub.seatsPurchased,
        };
      }),
    };
    return wrapResponse(enriched, undefined, req.requestId);
  }

  @Get(':orgId')
  @ApiOperation({ summary: 'Get tenant detail with billing summary' })
  @ApiParam({ name: 'orgId' })
  @ApiOkResponse({ description: 'Org profile, subscription, and entitlements.' })
  async getTenant(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Param('orgId') orgId: string,
    @Req() req: { requestId?: string },
  ) {
    const [org, subscription, entitlements] = await Promise.all([
      firstValueFrom(
        this.adminClient.send(NATS_PATTERNS.ADMIN.GET_ORG, {
          userId: operator.operatorId,
          orgId: null,
          role: 'platform_admin',
          targetOrgId: orgId,
        }),
      ),
      firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.GET_SUBSCRIPTION, { orgId }),
      ).catch(() => null),
      firstValueFrom(
        this.billingClient.send(NATS_PATTERNS.BILLING.GET_ENTITLEMENTS, { orgId }),
      ).catch(() => null),
    ]);
    return wrapResponse({ org, subscription, entitlements }, undefined, req.requestId);
  }

  @Post()
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('tenant.provision')
  @ApiOperation({ summary: 'Provision a new tenant org + admin user' })
  @ApiBody({ type: ProvisionTenantDto })
  @ApiCreatedResponse({ description: 'Tenant provisioned.' })
  @ApiBadRequestResponse({
    description: 'Invalid input (e.g. org name too short, invalid email).',
  })
  @ApiConflictResponse({
    description:
      'Provisioning conflict (e.g. suspended admin account). Existing emails are linked as a new workspace membership.',
  })
  async provisionTenant(
    @Body() body: ProvisionTenantDto,
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Req() req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.platformClient.send(NATS_PATTERNS.PLATFORM.PROVISION_TENANT, {
          ...body,
          operatorId: operator.operatorId,
          operatorEmail: undefined,
        }),
      );
      return wrapResponse(data, undefined, req.requestId);
    } catch (err) {
      rethrowRpcClientError(err, {
        code: 'PROVISION_FAILED',
        message: 'Tenant provisioning failed',
      });
    }
  }

  @Patch(':orgId/status')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('tenant.status.update')
  @ApiOperation({ summary: 'Activate or deactivate a tenant workspace' })
  @ApiParam({ name: 'orgId' })
  @ApiBody({ type: UpdateTenantStatusDto })
  @ApiOkResponse({ description: 'Status updated.' })
  async updateTenantStatus(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Param('orgId') orgId: string,
    @Body() body: UpdateTenantStatusDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_ORG_STATUS, {
        userId: operator.operatorId,
        orgId: null,
        role: 'platform_admin',
        targetOrgId: orgId,
        isActive: body.isActive,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch(':orgId/subscription')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('tenant.subscription.override')
  @ApiOperation({ summary: 'Manual subscription override (Enterprise deals)' })
  @ApiParam({ name: 'orgId' })
  @ApiOkResponse({ description: 'Subscription override applied.' })
  async overrideTenantSubscription(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Param('orgId') orgId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    // Billing owns the plan; it emits billing.subscription.changed so user-svc
    // mirrors organizations.plan. No manual cross-service plan sync needed here.
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.UPDATE_ORG_SUBSCRIPTION, {
        orgId,
        updatedBy: operator.operatorId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch(':orgId/tenant')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('tenant.tier.update')
  @ApiOperation({ summary: 'Update tenant tier / enterprise settings' })
  @ApiParam({ name: 'orgId' })
  @ApiOkResponse({ description: 'Tenant tier updated.' })
  async updateTenantTier(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Param('orgId') orgId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_ORG_TENANT, {
        userId: operator.operatorId,
        orgId: null,
        role: 'platform_admin',
        targetOrgId: orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}

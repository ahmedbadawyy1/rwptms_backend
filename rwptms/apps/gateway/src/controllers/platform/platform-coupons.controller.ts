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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, PlatformRoles, PlatformOperatorRole } from '@rwptms/shared';
import { PlatformRolesGuard } from '../../auth/platform-roles.guard';
import { PlatformAuthGuard } from '../../auth/platform-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  CouponListResponseDto,
  CouponSubscriberListQueryDto,
  CreatePlatformCouponDto,
  PlatformAnalyticsResponseDto,
  UpdatePlatformCouponDto,
} from './dto/platform-saas.dto';

type OrgSummary = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  isActive: boolean;
};

@ApiTags('Platform Coupons')
@ApiExtraModels(CouponListResponseDto)
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'platform/coupons', version: '1' })
@UseGuards(PlatformAuthGuard, PlatformRolesGuard)
@PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
@ApiBearerAuth('platform-access-token')
export class PlatformCouponsController {
  constructor(
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  private async enrichWithOrgs<T extends { orgId: string }>(
    rows: T[],
  ): Promise<Array<T & { orgName: string | null; orgSlug: string | null; orgIsActive: boolean | null }>> {
    const orgIds = [...new Set(rows.map((row) => row.orgId))];
    if (!orgIds.length) {
      return rows.map((row) => ({
        ...row,
        orgName: null,
        orgSlug: null,
        orgIsActive: null,
      }));
    }

    const orgs = (await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_ORGS_BY_IDS, {
        orgIds,
        callerService: 'gateway',
      }),
    )) as OrgSummary[];

    const byId = new Map(orgs.map((org) => [org.id, org]));
    return rows.map((row) => {
      const org = byId.get(row.orgId);
      return {
        ...row,
        orgName: org?.name ?? null,
        orgSlug: org?.slug ?? null,
        orgIsActive: org?.isActive ?? null,
      };
    });
  }

  @Get()
  @ApiOperation({
    summary: 'List promotional coupons',
    description:
      'Returns all plan-linked coupon offers for platform admins. ' +
      'Coupons are validated by customers via `POST /v1/billing/offers/validate` and applied at Stripe checkout.',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({ name: 'planId', required: false, description: 'Filter by plan UUID' })
  @ApiOkResponse({
    description: 'Paginated coupon list.',
    type: CouponListResponseDto,
  })
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('planId') planId?: string,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_COUPONS, {
        page: page ? parseInt(page, 10) : 1,
        limit: limit ? parseInt(limit, 10) : 50,
        planId,
      }),
    );
    return wrapResponse(data, undefined, req?.requestId);
  }

  @Post()
  @ApiOperation({
    summary: 'Create a promotional coupon',
    description:
      'Creates a new coupon offer tied to a plan. Set validity window and max redemptions. ' +
      'Public coupons appear in marketing flows; redemption is tracked on successful Stripe checkout.',
  })
  @ApiBody({ type: CreatePlatformCouponDto })
  @ApiCreatedResponse({
    description: 'Created coupon offer.',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
        data: { type: 'object', description: 'Created offer record' },
      },
    },
  })
  async create(@Body() body: CreatePlatformCouponDto, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.CREATE_COUPON, body),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get(':id/orgs')
  @ApiOperation({
    summary: 'List organizations that redeemed a coupon',
    description:
      'Returns orgs whose subscription has `appliedOfferId` set to this coupon. ' +
      'Enriched with org name and slug from user-svc.',
  })
  @ApiParam({ name: 'id', description: 'Coupon offer UUID' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiOkResponse({ description: 'Paginated orgs that used this coupon.' })
  async listCouponOrgs(
    @Param('id') id: string,
    @Query() query: CouponSubscriberListQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const billing = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.LIST_COUPON_ORGS, {
        offerId: id,
        page: query.page ?? 1,
        limit: query.limit ?? 50,
      }),
    );
    const items = await this.enrichWithOrgs(
      (billing.items ?? []) as Array<{ orgId: string }>,
    );
    return wrapResponse({ ...billing, items }, undefined, req.requestId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a coupon by id' })
  @ApiParam({ name: 'id', description: 'Coupon offer UUID' })
  @ApiOkResponse({ description: 'Coupon offer with linked plan.' })
  async get(@Param('id') id: string, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.GET_COUPON, { offerId: id }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a coupon',
    description:
      'Partial update: name, discount, validity window, max redemptions, active/public flags. ' +
      'Cannot change coupon code or plan after creation.',
  })
  @ApiParam({ name: 'id', description: 'Coupon offer UUID' })
  @ApiBody({ type: UpdatePlatformCouponDto })
  @ApiOkResponse({
    description: 'Updated coupon offer.',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', example: true },
        data: { type: 'object', description: 'Updated offer record' },
      },
    },
  })
  async update(
    @Param('id') id: string,
    @Body() body: UpdatePlatformCouponDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.billingClient.send(NATS_PATTERNS.BILLING.UPDATE_COUPON, { offerId: id, ...body }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}

@ApiTags('Platform Analytics')
@ApiExtraModels(PlatformAnalyticsResponseDto)
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'platform/analytics', version: '1' })
@UseGuards(PlatformAuthGuard, PlatformRolesGuard)
@PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN, PlatformOperatorRole.PLATFORM_SUPPORT)
@ApiBearerAuth('platform-access-token')
export class PlatformAnalyticsController {
  constructor(
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Platform SaaS metrics dashboard',
    description:
      'Aggregated billing and tenant metrics for the Taskio operator console: ' +
      'subscription counts by status, estimated MRR, active tenants, and total org/user counts. ' +
      'Read-only; suitable for admin dashboard widgets.',
  })
  @ApiOkResponse({
    description: 'Combined billing and user-service statistics.',
    type: PlatformAnalyticsResponseDto,
  })
  async getAnalytics(@Req() req: { requestId?: string }) {
    // activeTenants comes from billing: deactivating a tenant now pauses its
    // subscription (org.deactivated → billing), so subscription status is the
    // authoritative signal for active/billable tenants.
    const [billing, userStats] = await Promise.all([
      firstValueFrom(this.billingClient.send(NATS_PATTERNS.BILLING.GET_ANALYTICS, {})),
      firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.PLATFORM_STATS, {}),
      ).catch(() => ({ orgCount: 0, userCount: 0 })),
    ]);
    return wrapResponse({ ...billing, ...userStats }, undefined, req.requestId);
  }
}
